// One-time job: moves OLD receipts / review screenshots / complaint media out of the PUBLIC bucket (maxs-media)
// into the PRIVATE bucket (maxs-private) and rewrites the database to store only the PATH.
// Order per file: copy to private -> update the database -> delete the public copy. Safe to run again.
// Usage (project folder, .env.local filled in):
//   node scripts/migrate_private_media.js          -> dry run (counts only)
//   node scripts/migrate_private_media.js --apply  -> does it
try{require('dotenv').config({path:'.env.local'})}catch{}
const {sb,privateUpload,PRIVATE_PATH}=require('../api/_lib');
const APPLY=process.argv.includes('--apply');
const URL_=(process.env.SUPABASE_URL||'').replace(/\/$/,'');
const KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'';
const PRE=URL_+'/storage/v1/object/public/maxs-media/';
const pathOf=u=>typeof u==='string'&&u.startsWith(PRE)&&PRIVATE_PATH.test(u.slice(PRE.length))?u.slice(PRE.length):null;
const stats={moved:0,failed:0,seen:0};
const toDelete=[];

async function move(u){
  const path=pathOf(u); if(!path) return null;
  stats.seen++;
  if(!APPLY) return null;
  const r=await fetch(u); if(!r.ok) throw new Error('download '+r.status+' '+path);
  const type=r.headers.get('content-type')||'application/octet-stream';
  await privateUpload(path,Buffer.from(await r.arrayBuffer()),type);   // same path in the private bucket
  toDelete.push(path);
  return path;
}
async function run(table,col,label){
  const skip=[];
  for(;;){
    const ex=skip.length?`&id=not.in.(${skip.map(encodeURIComponent).join(',')})`:'';
    const rows=await sb(`${table}?select=id,${col}&${col}=like.${encodeURIComponent(PRE+'*')}${ex}&order=id.asc&limit=50`);
    if(!rows.length) break;
    if(!APPLY){ stats.seen+=rows.length; console.log(label+': found',rows.length,'(first batch) - run with --apply'); break; }
    for(const r of rows){
      try{
        const p=await move(r[col]); if(!p) throw new Error('unrecognised link');
        await sb(`${table}?id=eq.${encodeURIComponent(r.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({[col]:p})});
        stats.moved++;
      }catch(e){stats.failed++;skip.push(String(r.id));console.error(label,r.id,'left as is:',e.message)}
    }
  }
}
async function runChats(){
  let from=0; const step=100;
  for(;;){
    const rows=await sb(`complaints?select=id,chat&order=id.asc&offset=${from}&limit=${step}`);
    if(!rows.length) break; from+=step;
    for(const c of rows){
      const chat=Array.isArray(c.chat)?c.chat:[]; if(!chat.some(m=>m&&pathOf(m.media_url))) continue;
      if(!APPLY){ stats.seen++; continue; }
      try{
        const out=[]; for(const m of chat){ const p=m&&pathOf(m.media_url)?await move(m.media_url):null; out.push(p?{...m,media_url:p}:m); }
        await sb(`complaints?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({chat:out})});
        stats.moved++;
      }catch(e){stats.failed++;console.error('complaint',c.id,'left as is:',e.message)}
    }
  }
}
(async()=>{
  if(!URL_||!KEY){console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');process.exit(1)}
  await run('orders','payment_screenshot_url','orders');
  await run('google_reviews','screenshot_url','reviews');
  await runChats();
  if(APPLY){
    // Only after every database row points at the private copy do we remove the public originals.
    let del=0;
    for(const p of toDelete){
      const r=await fetch(`${URL_}/storage/v1/object/maxs-media/${p}`,{method:'DELETE',headers:{apikey:KEY,Authorization:'Bearer '+KEY}}).catch(()=>null);
      if(r&&(r.ok||r.status===404)) del++;
    }
    console.log(`Finished. Moved ${stats.moved}, failed ${stats.failed}, public copies deleted ${del}/${toDelete.length}.`);
  }else console.log(`Dry run: ${stats.seen} item(s) would be moved.`);
})().catch(e=>{console.error(e);process.exit(1)});
