// Housekeeping for customer-uploaded pictures (payment receipts, Google-review screenshots, complaint-chat media).
// Old files of FINISHED things are deleted from Supabase Storage (and inline copies are cleared), so storage and the DB stay small.
// Retention = env MAXS_MEDIA_RETENTION_DAYS (default 90, set 0 to disable). Called from api/cron.js once a day.
// Only these folders are ever touched: receipts/ reviews/ complaints/  (menu / offer pictures are never deleted).
const {sb}=require('./_lib');
const BUCKET='maxs-media', PRIVATE='maxs-private', FOLDERS=/^(receipts|reviews|complaints)\/[A-Za-z0-9._-]+$/;
const BATCH=150;   // per table per run; the daily cron catches up on a backlog over a few days
const env=()=>({url:(process.env.SUPABASE_URL||'').replace(/\/$/,''),key:process.env.SUPABASE_SERVICE_ROLE_KEY||''});
const days=()=>{const v=process.env.MAXS_MEDIA_RETENTION_DAYS; const n=v==null||v===''?90:Number(v); return Number.isFinite(n)&&n>0?Math.max(7,Math.floor(n)):0};
const PLACEHOLDER='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="90"><rect width="100%" height="100%" fill="#f1f1f1"/><text x="50%" y="50%" font-size="14" fill="#777" text-anchor="middle" dominant-baseline="middle">انتهت مدة حفظ الصورة</text></svg>');
// A stored value is either a bare path in the PRIVATE bucket (new) or an old public URL in maxs-media (before the migration).
function locate(u){
  if(typeof u!=='string'||!u) return null;
  if(FOLDERS.test(u)) return {bucket:PRIVATE,name:u};
  const {url}=env(); const pre=url+'/storage/v1/object/public/'+BUCKET+'/';
  return u.startsWith(pre)?{bucket:BUCKET,name:u.slice(pre.length)}:null;
}
function storageName(u){ const l=locate(u); return l?l.name:null; }
async function removeFile(u){
  const l=locate(u); if(!l||!FOLDERS.test(l.name)) return false;
  const {url,key}=env();
  const r=await fetch(`${url}/storage/v1/object/${l.bucket}/${l.name}`,{method:'DELETE',headers:{apikey:key,Authorization:'Bearer '+key}}).catch(()=>null);
  return !!(r&&(r.ok||r.status===404));
}
async function receipts(cut){
  const rows=await sb(`orders?select=id,payment_screenshot_url&payment_screenshot_url=not.is.null&payment_screenshot_url=not.like.${encodeURIComponent('data:image/svg+xml*')}&order_status=in.(delivered,done,cancelled)&created_at=lt.${encodeURIComponent(cut)}&order=created_at.asc&limit=${BATCH}`).catch(()=>[]);
  let n=0;
  for(const o of rows||[]){
    const u=String(o.payment_screenshot_url||''); if(!u) continue;
    if(storageName(u)&&!await removeFile(u)) continue;          // could not delete the file -> keep the link, retry tomorrow
    await sb(`orders?id=eq.${encodeURIComponent(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({payment_screenshot_url:PLACEHOLDER})}).then(()=>{n++}).catch(()=>{});
  }
  return n;
}
async function reviews(cut){
  const rows=await sb(`google_reviews?select=id,screenshot_url&screenshot_url=neq.&status=in.(approved,rejected)&created_at=lt.${encodeURIComponent(cut)}&order=created_at.asc&limit=${BATCH}`).catch(()=>[]);
  let n=0;
  for(const r of rows||[]){
    const u=String(r.screenshot_url||''); if(!u) continue;
    if(storageName(u)&&!await removeFile(u)) continue;
    await sb(`google_reviews?id=eq.${encodeURIComponent(r.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({screenshot_url:''})}).then(()=>{n++}).catch(()=>{});
  }
  return n;
}
async function complaints(cut){
  const rows=await sb(`complaints?select=id,chat&status=eq.closed&closed_at=lt.${encodeURIComponent(cut)}&order=closed_at.asc&limit=${BATCH}`).catch(()=>[]);
  let n=0;
  for(const c of rows||[]){
    const chat=Array.isArray(c.chat)?c.chat:[]; let changed=false; const out=[];
    for(const m of chat){
      if(m&&m.media_url&&(m.kind==='image'||m.kind==='audio')&&storageName(m.media_url)){
        if(await removeFile(m.media_url)){ out.push({...m,kind:'text',text:'(تم حذف المرفق بعد مدة الحفظ)',media_url:''}); changed=true; } else out.push(m);
      } else out.push(m);
    }
    if(changed) await sb(`complaints?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({chat:out})}).then(()=>{n++}).catch(()=>{});
  }
  return n;
}
async function run(now=Date.now()){
  const d=days(); if(!d) return {ran:false};
  const cut=new Date(now-d*86400000).toISOString();
  const res={ran:true,days:d};
  for(const [k,f] of [['orders',receipts],['reviews',reviews],['complaints',complaints]]){ try{ res[k]=await f(cut) }catch(e){ res[k]='error' } }
  return res;
}
module.exports={run,days,storageName,PLACEHOLDER};
