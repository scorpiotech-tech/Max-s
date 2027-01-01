// رسائل الفرع للعميل (بند 5): الموظف / الكول سنتر يبعت رسالة حرة على أي أوردر، والعميل يشوفها في صفحة التتبع ويجيله إشعار.
// الجدول: supabase/2026-10-19_branch_messages.sql (لو لسه ما اتشغلش: الإرسال بيرجّع رسالة واضحة، والتتبع بيشتغل عادي من غير رسائل).
const {sb,sendPush}=require('./_lib');
const {displayNumber}=require('./_ordernum');

const MAX_LEN=500;
const NO_TABLE='جدول رسائل الفرع مش موجود — شغّل ملف supabase/2026-10-19_branch_messages.sql في Supabase الأول';
const enc=encodeURIComponent;

function clean(t){
  return String(t==null?'':t).replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim().slice(0,MAX_LEN);
}
function missingTable(e){
  return !!e&&(e.status===404||/branch_messages|PGRST205|42P01/.test(String(e.message||'')+JSON.stringify(e.data||'')));
}

// kind: 'staff' | 'callcenter'. Returns {row} or {err:[status,message]}. Scope/permission checks are done by the caller.
async function send({orderId,text,kind,name}){
  const msg=clean(text);
  if(msg.length<2)return {err:[400,'اكتب الرسالة الأول']};
  const orows=await sb(`orders?select=id,order_number,branch_id,customer_id&id=eq.${enc(orderId||'')}&limit=1`).catch(()=>[]);
  const o=Array.isArray(orows)?orows[0]:null;
  if(!o)return {err:[404,'الأوردر غير موجود']};
  if(!o.customer_id)return {err:[409,'الأوردر ده مش مربوط بعميل']};
  let row=null;
  try{
    const r=await sb('branch_messages',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({
      order_id:o.id,branch_id:o.branch_id||null,customer_id:o.customer_id,
      sender_kind:kind==='callcenter'?'callcenter':'staff',sender_name:String(name||'').slice(0,60)||null,text:msg})});
    row=Array.isArray(r)?r[0]:r;
  }catch(e){
    if(missingTable(e))return {err:[500,NO_TABLE]};
    throw e;
  }
  // push to the customer's device (best effort, never blocks or fails the send)
  try{
    const body=msg.length>110?msg.slice(0,107)+'...':msg;
    await Promise.race([
      sendPush([{kind:'customer',ids:[o.customer_id]}],{title:'MAXS — رسالة من الفرع على طلب '+displayNumber(o.order_number),body,tag:'order-msg-'+o.id,url:'/track'}),
      new Promise(r=>setTimeout(r,4000))]);
  }catch(e){console.error('branch message push',e.message)}
  return {row};
}

// What the CUSTOMER sees: {orderId: [{id,from,text,created_at,unread}]}, oldest first. The staff name is not exposed.
async function listFor(orderIds){
  const ids=[...new Set((orderIds||[]).filter(Boolean).map(String))],out={};
  if(!ids.length)return out;
  const rows=await sb(`branch_messages?select=id,order_id,sender_kind,text,created_at,read_at&order_id=in.(${ids.map(enc).join(',')})&order=created_at.asc&limit=500`).catch(()=>[]);
  for(const r of (Array.isArray(rows)?rows:[])){
    (out[String(r.order_id)]=out[String(r.order_id)]||[]).push({id:r.id,from:r.sender_kind==='callcenter'?'خدمة العملاء':'الفرع',text:r.text,created_at:r.created_at,unread:!r.read_at});
  }
  return out;
}

// What the STAFF / call-center sees for one order (includes who sent it and whether the customer opened it).
async function listOrder(orderId){
  const rows=await sb(`branch_messages?select=id,sender_kind,sender_name,text,created_at,read_at&order_id=eq.${enc(orderId||'')}&order=created_at.asc&limit=100`).catch(()=>[]);
  return Array.isArray(rows)?rows:[];
}

// The customer opened the box: stamp every unread message of this order (first open only).
async function markRead(orderId){
  try{await sb(`branch_messages?order_id=eq.${enc(orderId||'')}&read_at=is.null`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({read_at:new Date().toISOString()})});return true}
  catch(e){return false}
}

module.exports={send,listFor,listOrder,markRead,clean,MAX_LEN,NO_TABLE};
