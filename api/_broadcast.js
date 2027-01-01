// إشعارات جماعية للعملاء (من مدير الكول سنتر): كل العملاء المشتركين، أو عملاء فرع معين.
// "عملاء الفرع" = اللي طلبوا من الفرع ده قبل كده. بيوصل للي مشترك في الإشعارات بس (جدول push_subscriptions، kind='customer').
// الإرسال على دفعات متوازية وفيه سقف وقت، فلو العدد كبير جدًا بيرجّع كام جهاز لسه ماتبعتلوش بدل ما الدالة تقف في النص.
const {sb}=require('./_lib');
const enc=encodeURIComponent;
const MAX_TITLE=60, MAX_BODY=180, WORKERS=30, BUDGET_MS=40000;

function clean(b){
  const norm=(v,n)=>String(v==null?'':v).replace(/\s+/g,' ').trim().slice(0,n);
  const title=norm(b&&b.title,MAX_TITLE), body=norm(b&&b.body,MAX_BODY);
  if(!title)return {err:'اكتب عنوان الإشعار'};
  if(!body)return {err:'اكتب نص الرسالة'};
  return {title,body};
}
async function pagedAll(path,max=200000){
  const out=[];
  for(let off=0;off<max;off+=1000){const r=await sb(`${path}&limit=1000&offset=${off}`);out.push(...r);if(r.length<1000)break}
  return out;
}
// branchId '' = كل العملاء
async function recipients(branchId){
  let owners=null;
  if(branchId){
    const rows=await pagedAll(`orders?select=customer_id&branch_id=eq.${enc(branchId)}&customer_id=not.is.null&order=id.asc`);
    owners=new Set(rows.map(r=>String(r.customer_id)));
    if(!owners.size)return {subs:[],customers:0};
  }
  let subs=await pagedAll('push_subscriptions?select=id,owner_id,sub&kind=eq.customer&order=id.asc');
  if(owners)subs=subs.filter(s=>owners.has(String(s.owner_id)));
  return {subs,customers:new Set(subs.map(s=>String(s.owner_id))).size};
}
async function preview(branchId){const r=await recipients(branchId);return {customers:r.customers,devices:r.subs.length}}

async function send({title,body,branchId,url}){
  if(!process.env.VAPID_PUBLIC_KEY||!process.env.VAPID_PRIVATE_KEY){const e=new Error('الإشعارات مش متفعّلة على السيرفر (مفاتيح VAPID ناقصة)');e.status=503;throw e}
  const wp=require('web-push');
  wp.setVapidDetails(process.env.VAPID_SUBJECT||'mailto:admin@example.com',process.env.VAPID_PUBLIC_KEY,process.env.VAPID_PRIVATE_KEY);
  const {subs,customers}=await recipients(branchId);
  const payload=JSON.stringify({title,body,tag:'broadcast-'+Date.now(),url:url||'/menu'});
  const deadline=Date.now()+BUDGET_MS, reached=new Set();
  let i=0,sent=0,failed=0,gone=0,done=0;
  const worker=async()=>{
    while(i<subs.length&&Date.now()<deadline){
      const s=subs[i++];
      try{await wp.sendNotification(s.sub,payload,{TTL:86400});sent++;reached.add(String(s.owner_id))}
      catch(e){
        if(e&&(e.statusCode===404||e.statusCode===410)){gone++;await sb(`push_subscriptions?id=eq.${enc(s.id)}`,{method:'DELETE'}).catch(()=>{})}
        else{failed++;console.error('broadcast push failed',e&&e.statusCode||'',String(e&&(e.body||e.message)||'').slice(0,100))}
      }
      done++;
    }
  };
  await Promise.all(Array.from({length:Math.min(WORKERS,subs.length)},worker));
  return {customers,devices:subs.length,sent,reached:reached.size,failed,gone,unsent:subs.length-done};
}
module.exports={clean,preview,send,recipients,MAX_TITLE,MAX_BODY};
