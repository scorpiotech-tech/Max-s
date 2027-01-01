// One-time job: moves OLD receipts that are stored inside the orders table (data:image/...;base64,...)
// to Supabase Storage and replaces them with a link. Safe to run again (it only touches rows still starting with "data:").
// Usage (from the project folder, with .env filled in):
//   node scripts/migrate_receipts.js          -> shows how many rows would change (dry run)
//   node scripts/migrate_receipts.js --apply  -> does it
try{require('dotenv').config({path:'.env.local'})}catch{}
const crypto=require('crypto');
const {sb,storageUpload}=require('../api/_lib');
const APPLY=process.argv.includes('--apply');
(async()=>{
  let done=0,failed=0;
  const skipped=[];   // rows that could not be converted stay untouched in the table; we just don't pick them again in this run
  for(;;){
    const skip=skipped.length?`&id=not.in.(${skipped.map(encodeURIComponent).join(',')})`:'';
    const rows=await sb(`orders?select=id,payment_screenshot_url&payment_screenshot_url=like.data:*${skip}&order=created_at.asc&limit=20`);
    if(!rows.length)break;
    if(!APPLY){console.log('Dry run: found rows with an inline receipt (first batch:',rows.length,'). Run again with --apply to convert them.');break}
    for(const r of rows){
      try{
        const m=String(r.payment_screenshot_url).match(/^data:(image\/(?:jpeg|png|webp));base64,/);
        if(!m)throw new Error('not a supported image');
        const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[m[1]];
        const url=await storageUpload(`receipts/${Date.now()}-${crypto.randomBytes(12).toString('hex')}.${ext}`,Buffer.from(String(r.payment_screenshot_url).slice(m[0].length),'base64'),m[1]);
        await sb(`orders?id=eq.${encodeURIComponent(r.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({payment_screenshot_url:url})});
        done++;
      }catch(e){failed++;skipped.push(String(r.id));console.error('order',r.id,'left as is:',e.message)}
    }
    console.log('converted so far:',done,'failed:',failed);
  }
  console.log(APPLY?`Finished. Converted ${done}, failed ${failed}.`:'');
})().catch(e=>{console.error(e);process.exit(1)});
