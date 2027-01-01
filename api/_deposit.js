// Deposit (down payment) for CASH orders. The server decides everything; the browser only shows what it is told.
//
// A cash order needs a deposit when ANY of these is true (all amounts are the order TOTAL after discount, delivery included;
// thresholds come from SCH.depositSettings(settings, branchId) = site value, overridden per branch):
//   over_limit   total >= deposit_limit
//   night        the order is for the night window (night_start_hour .. night_end_hour, Cairo) AND total > night_min_order AND delivery fee > night_min_delivery
//   after_cancel the customer already has cancel_daily_limit (default 2) cancelled orders in the same business day (customer / staff / call center) - a rejected receipt or rejected deposit does not count
// Important customer (real, not-cancelled orders >= vip_amount in the last vip_days, ALL branches): the over_limit reason alone does not
// ask for a deposit - the order waits for the branch to approve it ("vip_waiver"). Night / after_cancel still need a deposit.
//
// Waiting states (orders.order_status): 'awaiting_deposit' (receipt + transferred part waiting for review)
//                                      'awaiting_approval' (important customer, no deposit, waiting for the branch)
// Both are invisible to the receive / dispatch / sweep / 2-active-orders logic (they only look at new / preparing / out_for_delivery).
// Approve -> 'new' (normal order from here). Reject (reason required, shown to the customer) -> 'cancelled' (cancelled_by='deposit_rejected', points reversed).
// Columns: supabase/2026-10-18_deposit.sql
const {sb,tzParts,privateUpload,notifyNewOrder,notifyOrderStatus}=require('./_lib');
const SCH=require('./_sched');
const CB=require('./_cancelby');
const enc=encodeURIComponent;

const WAIT=['awaiting_deposit','awaiting_approval'];
const LABEL={awaiting_deposit:'مستني مراجعة الإيداع',awaiting_approval:'مستني موافقة الفرع'};
const REASONS={over_limit:'إجمالي الأوردر كبير',night:'أوردر بالليل',after_cancel:'أوردرات اتلغت النهاردة',vip_waiver:'عميل مهم — أوردر كبير من غير إيداع'};
const SQL_MSG='شغّل ملف SQL بتاع الإيداع في Supabase الأول (2026-10-18_deposit.sql)';

// Cairo hour inside [start, end) - also works when the window crosses midnight (22 -> 3). start === end means "no night rule".
function inNight(date,start,end){
  const h=tzParts(date).h; start=Number(start); end=Number(end);
  if(start===end)return false;
  return start<end?(h>=start&&h<end):(h>=start||h<end);
}
async function vipTotal(customerId,days){
  const since=new Date(Date.now()-Math.max(1,days)*86400000).toISOString();
  const rows=await sb(`orders?select=total&customer_id=eq.${enc(customerId)}&order_status=neq.cancelled&created_at=gte.${enc(since)}&limit=3000`).catch(()=>[]);
  return (Array.isArray(rows)?rows:[]).reduce((s,o)=>s+Number(o.total||0),0);
}
async function lastOrderWasCancelled(customerId){
  const r=(await sb(`orders?select=order_status,cancelled_by&customer_id=eq.${enc(customerId)}&order=created_at.desc&limit=1`).catch(()=>[]))[0];
  return !!(r&&r.order_status==='cancelled'&&!['receipt_rejected','deposit_rejected'].includes(r.cancelled_by));
}
// -> {needDeposit, waiver, reasons:[...], primary, dep}
async function evaluate({settings,branchId,customerId,total,deliveryFee,when,cancelsToday}){
  const dep=SCH.depositSettings(settings,branchId); const reasons=[];
  total=Number(total||0); deliveryFee=Number(deliveryFee||0);
  let over=dep.deposit_limit>0&&total>=dep.deposit_limit;
  if(inNight(when||new Date(),dep.night_start_hour,dep.night_end_hour)&&total>dep.night_min_order&&deliveryFee>dep.night_min_delivery)reasons.push('night');
  // بعد N إلغاءات في نفس يوم التشغيل (N = cancel_daily_limit، الافتراضي 2) الأوردر اللي بعدهم لازم ديبوزت. 0 = القاعدة مقفولة.
  const cLim=Number(SCH.getSettings(settings).cancel_daily_limit||0);
  if(customerId&&cLim>0&&Number(cancelsToday||0)>=cLim)reasons.push('after_cancel');
  let waiver=false;
  if(over){
    if(customerId&&dep.vip_amount>0&&await vipTotal(customerId,dep.vip_days)>=dep.vip_amount)waiver=true; else reasons.unshift('over_limit');
  }
  const needDeposit=reasons.length>0;
  return {needDeposit,waiver:waiver&&!needDeposit,reasons,primary:needDeposit?reasons[0]:(waiver?'vip_waiver':null),dep};
}
function needMsg(ev){return 'لازم تحوّل جزء ديبوزت من الأوردر علشان يتأكد ('+(REASONS[ev.primary]||'')+') — حوّل أي مبلغ وارفع صورة الإيصال، والباقي كاش عند الاستلام';}

// Receipt: small JPG/PNG/WEBP data-URL, kept in private storage (falls back to the inline image if storage is down, like online orders).
async function storeReceipt(dataUrl){
  const r=String(dataUrl||'');
  if(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(r))return {err:[400,'إيصال الإيداع لازم يكون صورة JPG أو PNG أو WEBP']};
  if(r.length>3*1024*1024)return {err:[413,'صورة الإيصال كبيرة، صغّرها وجرب تاني']};
  try{
    const mt=r.match(/^data:(image\/(?:jpeg|png|webp));base64,/);
    const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[mt[1]];
    return {url:await privateUpload(`receipts/${Date.now()}-${require('crypto').randomBytes(12).toString('hex')}.${ext}`,Buffer.from(r.slice(mt[0].length),'base64'),mt[1])};
  }catch(e){console.error('deposit receipt upload failed, keeping inline image:',e.message);return {url:r}}
}
// d = what the customer sent: {amount}. The deposit is paid ONLINE through Kashier (api/kashier.js): any amount above 0 up to the total is accepted, the rest is cash.
const DEPOSIT_PCT=0.25;   // the site decides the deposit (a quarter of the total, rounded up): any amount sent by the browser is ignored
const depositAmount=total=>{const t=Number(total);return (Number.isFinite(t)&&t>0)?Math.min(t,Math.max(1,Math.ceil(t*DEPOSIT_PCT))):0};
async function parseDeposit(d,total){
  if(!d||typeof d!=='object'||Array.isArray(d))return {none:true};
  const amount=depositAmount(total);
  if(!(amount>0))return {err:[400,'إجمالي الأوردر غير صحيح']};
  return {amount};
}
const waitingCount=async customerId=>{
  const r=await sb(`orders?select=id&customer_id=eq.${enc(customerId)}&order_status=in.(${WAIT.join(',')})&limit=20`).catch(()=>[]);
  return Array.isArray(r)?r.length:0;
};

// Branch decision, shared by staff and call center. The PATCH only applies while the order is still waiting, so two people can't decide twice.
async function decide({orderId,approved,reason,by}){
  const o=(await sb(`orders?select=id,order_number,order_type,branch_id,total,order_status&id=eq.${enc(orderId||'')}&limit=1`).catch(()=>[]))[0];
  if(!o)return {err:[404,'الأوردر غير موجود']};
  if(!WAIT.includes(o.order_status))return {err:[409,'الأوردر ده اتراجع قبل كده']};
  const who=String(by||'staff').slice(0,80), now=new Date().toISOString(), cond=`orders?id=eq.${enc(o.id)}&order_status=in.(${WAIT.join(',')})`;
  if(!approved){
    const why=String(reason||'').replace(/[\u0000-\u001f]+/g,' ').trim().slice(0,300);
    if(!why)return {err:[400,'اكتب سبب الرفض — بيظهر للعميل']};
    const rows=await CB.patchCancelled(cond,{order_status:'cancelled',deposit_status:'rejected',deposit_reject_reason:why,deposit_decided_at:now,deposit_decided_by:who},'deposit_rejected','return=representation');
    if(!Array.isArray(rows)||!rows.length)return {err:[409,'الأوردر ده اتراجع قبل كده']};
    await require('./_orderpoints').reverseOrderPoints(o.id,{refundUsed:false}).catch(e=>console.error('deposit reject points',e.message));
    try{await require('./_reviewrestore').restoreReviewDiscount(o.id)}catch(e){console.error('cancel review',e.message)}
    await notifyOrderStatus(o.id,'cancelled');
    return {ok:true,status:'cancelled'};
  }
  const rows=await sb(cond,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({order_status:'new',deposit_status:'approved',deposit_decided_at:now,deposit_decided_by:who})});
  if(!Array.isArray(rows)||!rows.length)return {err:[409,'الأوردر ده اتراجع قبل كده']};
  await notifyOrderStatus(o.id,'deposit_approved');
  await notifyNewOrder({id:o.id,orderNumber:o.order_number,branchId:o.branch_id,orderType:o.order_type,total:o.total});   // now it is a normal NEW order for the branch
  return {ok:true,status:'new'};
}
// [status, message] when the order is still waiting for the branch decision (so nobody can receive / send / deliver it by hand), else null.
async function waitErr(orderId){
  const o=(await sb(`orders?select=order_status&id=eq.${enc(orderId||'')}&limit=1`).catch(()=>[]))[0];
  return o&&WAIT.includes(o.order_status)?[409,'الأوردر ده '+LABEL[o.order_status]+' — اقبله أو ارفضه الأول']:null;
}
// Wording for the staff alert: total, transferred, remaining cash, reason.
function alertText(total,deposit,reason){
  total=Math.round(Number(total||0)); deposit=Math.round(Number(deposit||0));
  return 'الإجمالي '+total+' ج'+(deposit>0?' • محوّل '+deposit+' ج • متبقي كاش '+Math.max(0,total-deposit)+' ج':'')+' • '+(REASONS[reason]||'');
}
module.exports={WAIT,LABEL,REASONS,SQL_MSG,inNight,evaluate,needMsg,storeReceipt,parseDeposit,waitingCount,decide,waitErr,alertText};
