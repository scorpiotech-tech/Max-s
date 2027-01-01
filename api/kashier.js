// Online payment through Kashier (Hosted Payment Page). Replaces the old manual flow (transfer + receipt photo + staff review).
//
// Flow:
//   1. api/orders.js saves an order with order_status='awaiting_payment' (hidden from branch / call center, no staff push) and
//      returns pay_url (Kashier Hosted Payment Page, hash made here on the server).
//   2. The customer pays on Kashier, then is sent back to  /api/kashier?action=return  (signature checked) -> /track
//   3. Kashier also calls us:  POST /api/kashier?action=webhook  (x-kashier-signature checked). THIS is the source of truth:
//      only here the order moves to 'new' and the branch gets the push. The return page can confirm too (same code, idempotent).
//   4. cron (api/cron.js) cancels orders still unpaid after KASHIER_EXPIRE_MIN minutes (default 15).
//
// Env (.env on the server):
//   KASHIER_MID        merchant id, like MID-123-123
//   KASHIER_API_KEY    Payment API Key (NOT the Secret Key) - Kashier dashboard > Integrations
//   KASHIER_MODE       test | live   (default test)
//   KASHIER_HPP_URL    Hosted Payment Page base URL (default https://payments.kashier.io/)
//   SITE_URL           default https://www.mrmaxs.com
//   KASHIER_ALLOWED_METHODS  optional, e.g. card,wallet,fawry
//   KASHIER_EXPIRE_MIN       optional, default 15
// Columns: supabase/2026-11-16_kashier.sql
const crypto=require('crypto');
const {json,fail,sb,first,rateLimit,notifyNewOrder,notifyOrderStatus,customerFromTokenStrict}=require('./_lib');
const enc=encodeURIComponent;

function cfg(){
  return {
    mid:String(process.env.KASHIER_MID||'').trim(),
    key:String(process.env.KASHIER_API_KEY||'').trim(),
    mode:String(process.env.KASHIER_MODE||'test').toLowerCase()==='live'?'live':'test',
    hpp:String(process.env.KASHIER_HPP_URL||'https://payments.kashier.io/').trim(),
    site:String(process.env.SITE_URL||'https://www.mrmaxs.com').trim().replace(/\/+$/,''),
    methods:String(process.env.KASHIER_ALLOWED_METHODS||'').trim(),
    expireMin:Math.max(5,Number(process.env.KASHIER_EXPIRE_MIN||15)||15)
  };
}
const configured=()=>{const c=cfg();return !!(c.mid&&c.key)};
const hmac=(data,key)=>crypto.createHmac('sha256',key).update(data).digest('hex');
const safeEq=(a,b)=>{a=Buffer.from(String(a||'').toLowerCase());b=Buffer.from(String(b||'').toLowerCase());return a.length===b.length&&crypto.timingSafeEqual(a,b)};
// The same string must be used in the hash and in the URL.
const fmtAmount=n=>{const v=Math.round(Number(n)*100)/100;return Number.isInteger(v)?String(v):v.toFixed(2)};
const strictEnc=v=>enc(String(v)).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());

// Order hash: HMAC-SHA256 of  /?payment=<mid>.<orderId>.<amount>.<currency>  with the Payment API Key.
function orderHash(orderId,amount,currency){
  const c=cfg();
  return hmac(`/?payment=${c.mid}.${orderId}.${amount}.${currency||'EGP'}`,c.key);
}
// -> Kashier Hosted Payment Page URL for one order. amountDue = the part paid online (whole total, or the deposit).
// Orders waiting for online payment carry a temporary number, so a cancelled / unpaid try never uses a slot in the day's counter.
// The real number is taken at the moment the payment is confirmed.
const _isTmpNum=n=>/^Order WAIT-/.test(String(n||''));
async function _realNumberFor(o){
  const ON=require('./_ordernum');
  const r=((await sb('orders?select=business_date&id=eq.'+enc(o.id)))||[])[0]||{};
  const f=r.business_date?('business_date=eq.'+enc(r.business_date)):('created_at=gte.'+enc(new Date(Date.now()-20*3600e3).toISOString()));
  const rows=await sb('orders?select=order_number,is_scheduled&'+f+'&limit=2000');
  return ON.nextOrderNumber(rows||[],!!o.is_scheduled);
}
function buildPayUrl(order,amountDue){
  const c=cfg(); if(!configured())throw Object.assign(new Error('الدفع الأونلاين لسه مش متظبط — كلّم الإدارة'),{status:503});
  const amount=fmtAmount(amountDue), currency='EGP', orderId=String(order.id);
  const q={
    merchantId:c.mid, orderId, amount, currency, hash:orderHash(orderId,amount,currency), mode:c.mode, type:'external', display:'ar',
    merchantRedirect:`${c.site}/api/kashier?action=return`,
    serverWebhook:`${c.site}/api/kashier?action=webhook`,
    description:('طلب MAXS '+(_isTmpNum(order.order_number)?'':(order.order_number||''))).slice(0,100)
  };
  if(c.methods)q.allowedMethods=c.methods;
  const base=c.hpp+(c.hpp.includes('?')?'&':(c.hpp.endsWith('/')?'?':'/?'));
  return base+Object.keys(q).map(k=>k+'='+enc(q[k])).join('&');
}

// Redirect signature: all query params in the order received, except signature, mode and our own 'action', joined as k=v with &.
function verifyReturn(rawQuery){
  const c=cfg(); if(!c.key)return null;
  const pairs=String(rawQuery||'').replace(/^\?/,'').split('&').filter(Boolean).map(p=>{const i=p.indexOf('=');const dec=s=>{try{return decodeURIComponent(s.replace(/\+/g,' '))}catch{return s}};return i<0?[dec(p),'']:[dec(p.slice(0,i)),dec(p.slice(i+1))]});
  const q={}; let sig=''; const parts=[];
  for(const [k,v] of pairs){ q[k]=v; if(k==='signature'){sig=v;continue} if(k==='mode'||k==='action')continue; parts.push(k+'='+v); }   // 'action' is OUR query param (merchantRedirect), not part of Kashier's signed response
  if(!sig)return null;
  return safeEq(hmac(parts.join('&'),c.key),sig)?q:null;
}
// Webhook signature: keys listed in data.signatureKeys, sorted, values URL-encoded, HMAC with the Payment API Key == x-kashier-signature header.
function verifyWebhook(body,header){
  const c=cfg(); if(!c.key||!body||typeof body!=='object')return false;
  const d=body.data; if(!d||!Array.isArray(d.signatureKeys)||!header)return false;
  const keys=d.signatureKeys.map(String).sort();
  const parts=[]; for(const k of keys){ const v=d[k]; if(v===undefined)continue; parts.push(v===null?k:k+'='+strictEnc(v)); }
  return safeEq(hmac(parts.join('&'),c.key),header);
}

const METHOD_AR={card:'كارت',wallet:'محفظة',fawry:'فوري',bank_installments:'تقسيط بنكي',valu:'valU',installment:'تقسيط'};
// What to show staff: "فيزا ****1118" / "محفظة" / "فوري"
function payLabel(method,brand,last4){
  const m=METHOD_AR[String(method||'').toLowerCase()]||(method?String(method):'أونلاين');
  if(String(method||'').toLowerCase()==='card'){ const b=String(brand||'').trim(); return (b||m)+(last4?' ****'+last4:''); }
  return m;
}
const last4Of=masked=>{const m=String(masked||'').match(/(\d{4})\D*$/);return m?m[1]:''};

// Confirms an order as paid. Safe to call many times (webhook retries, return page, both at once): the PATCH only matches while
// the order is still 'awaiting_payment', so exactly one call moves it and sends the branch push.
async function confirmPaid(p){
  { const _x=await require('./_addonpay').tryConfirm(p).catch(e=>{console.error('addon confirm',e.message);return null}); if(_x)return _x; }
  const o=await first(`orders?select=id,order_number,branch_id,order_type,total,order_status,payment_status,pay_kind,kashier_amount,deposit_amount,is_scheduled,scheduled_for&id=eq.${enc(p.orderId)}`).catch(()=>null);
  if(!o)return {code:404};
  const info={pay_method:String(p.method||'')||null,pay_card_brand:p.brand||null,pay_last4:p.last4||null,kashier_txn_id:p.txnId||null,paid_amount:Number(p.amount)};
  const done=['confirmed','deposit_paid'].includes(String(o.payment_status));
  if(done){ // already paid: only fill details the first call did not have
    if(p.method&&source(p)==='webhook')await sb(`orders?id=eq.${enc(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(info)}).catch(()=>{});
    return {code:409,already:true};
  }
  const due=Number(o.kashier_amount||0), paid=Number(p.amount);
  if(!(due>0)||!Number.isFinite(paid)||Math.abs(due-paid)>0.01){
    // Money arrived but not the amount we asked for: the order stays hidden, an admin must look (shown in the audit log / orders list).
    await sb(`orders?id=eq.${enc(o.id)}&order_status=eq.awaiting_payment`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(Object.assign({payment_status:'amount_mismatch'},info))}).catch(()=>{});
    console.error('kashier amount mismatch',o.id,'due',due,'paid',paid);
    return {code:200,mismatch:true};
  }
  if(o.order_status!=='awaiting_payment'){
    // Paid after the order expired / was cancelled: keep it cancelled, flag it so the money can be refunded from the Kashier dashboard.
    await sb(`orders?id=eq.${enc(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(Object.assign({payment_status:'paid_late'},info))}).catch(()=>{});
    console.error('kashier payment for a non-waiting order (refund needed)',o.id,o.order_status);
    // LATE-PAY-ALERT
    if(o.payment_status!=='paid_late'){
      try{
        const r=await first(`orders?select=customer_id&id=eq.${enc(o.id)}`);
        const cu=r&&r.customer_id?await first(`customers?select=*&id=eq.${enc(r.customer_id)}`).catch(()=>null):null;
        await notifyNewOrder({id:o.id,orderNumber:'ملغي',branchId:o.branch_id,orderType:o.order_type,total:Number(o.total||0),
          titleOverride:'MAXS — عميل دفع على أوردر ملغي',bodyExtra:'محتاج استرجاع أو إعادة الطلب '+((cu&&cu.phone)||'')});
      }catch(e){console.error('late pay alert',e.message)}
    }
    return {code:200,late:true};
  }
  const isDep=String(o.pay_kind)==='deposit';
  const patch=Object.assign({order_status:'new',payment_status:isDep?'deposit_paid':'confirmed',paid_at:new Date().toISOString()},info);
  if(isDep)patch.deposit_status='approved';
  let rows=null;
  for(let _try=0;_try<4;_try++){
    delete patch.order_number;
    if(_try<3&&_isTmpNum(o.order_number)){ try{ patch.order_number=await _realNumberFor(o); }catch(e){ console.error('kashier number',e.message); } }
    try{
      rows=await sb(`orders?id=eq.${enc(o.id)}&order_status=eq.awaiting_payment`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
      break;
    }catch(e){
      console.error('kashier confirm',e.message); rows=null;
      if(!/23505|duplicate key|uq_orders/i.test(String(e.message)+JSON.stringify(e.data||{})))break;
    }
  }
  if(Array.isArray(rows)&&rows[0]&&rows[0].order_number)o.order_number=rows[0].order_number;
  if(!Array.isArray(rows)||!rows.length)return {code:409,already:true};   // someone else confirmed it a moment ago
  const label=payLabel(p.method,p.brand,p.last4);
  const extra=isDep?('ديبوزت '+Math.round(paid)+' ج ('+label+') — المتبقي كاش '+Math.max(0,Math.round(Number(o.total||0)-paid))+' ج'):('مدفوع أونلاين '+label);
  try{
    await notifyNewOrder({id:o.id,orderNumber:o.order_number,branchId:o.branch_id,orderType:o.order_type,total:Number(o.total||0),scheduledFor:o.is_scheduled?o.scheduled_for:null,
      titleOverride:o.is_scheduled?'MAXS — أوردر مجدول جديد':'MAXS — أوردر جديد',bodyExtra:extra});
  }catch(e){console.error('kashier push',e.message)}
  try{ await notifyOrderStatus(o.id,'payment_confirmed'); }catch(e){}
  return {code:200,confirmed:true};
}
const source=p=>p.source||'';

// Cancel orders nobody paid in time (called from api/cron.js). Gives back the points he had reserved.
async function expireUnpaid(){
  try{await require('./_addonpay').expire()}catch(e){console.error('addon expire',e.message)}
  const c=cfg(); const before=new Date(Date.now()-c.expireMin*60000).toISOString();
  const rows=await sb(`orders?select=id,order_number&order_status=eq.awaiting_payment&created_at=lt.${enc(before)}&limit=200`).catch(()=>[]);
  if(!Array.isArray(rows)||!rows.length)return 0;
  const CB=require('./_cancelby'); const OP=require('./_orderpoints'); let n=0;
  for(const o of rows){
    try{
      // one PATCH (only while still unpaid) through the shared cancel helper, so the stamp is always written
      const got=await CB.patchCancelled(`orders?id=eq.${enc(o.id)}&order_status=eq.awaiting_payment`,{order_status:'cancelled',payment_status:'expired',cancel_reason:'انتهت مهلة الدفع الأونلاين'},'payment_expired','return=representation');
      if(!Array.isArray(got)||!got.length)continue;
      await OP.reverseOrderPoints(o.id,{refundUsed:true}).catch(()=>{});
      await require('./_reviewrestore').restoreReviewDiscount(o.id);
      n++;
    }catch(e){console.error('expire',o.id,e.message)}
  }
  return n;
}

async function readBody(req){return await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)})}
const redirect=(res,to)=>{res.statusCode=302;res.setHeader('Location',to);res.setHeader('Cache-Control','no-store');res.end()};

async function handler(req,res){
  try{
    const u=new URL(req.url,'http://x'); const action=u.searchParams.get('action')||'';
    const c=cfg();

    // ---- Kashier -> us (server to server). Answer fast, status code only. ----
    if(action==='webhook'&&req.method==='POST'){console.error('kashier webhook HIT');
      const body=await readBody(req);
      if(!verifyWebhook(body,req.headers['x-kashier-signature'])){console.error('kashier webhook REJECTED: signature',String(body&&body.event||''),String(body&&body.data&&body.data.merchantOrderId||''),'hdr='+(req.headers['x-kashier-signature']?'yes':'no'),'keys='+(body&&body.data&&Array.isArray(body.data.signatureKeys)?body.data.signatureKeys.length:'none'));res.statusCode=401;return res.end()}
      const d=body.data||{}, ev=String(body.event||'');
      const orderId=String(d.merchantOrderId||'');
      if(!/^[0-9a-f-]{36}$/i.test(orderId)){res.statusCode=200;return res.end()}   // not one of our orders
      if(!['pay','capture'].includes(ev)){res.statusCode=200;return res.end()}   // refunds etc.: nothing to do (refunds are made by hand in the Kashier dashboard)
      // event is NOT a success signal: read data.status
      console.error('kashier webhook OK-SIG',orderId,ev,String(d.status),String(d.amount));if(String(d.status)!=='SUCCESS'){
        await sb(`orders?id=eq.${enc(orderId)}&order_status=eq.awaiting_payment`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({kashier_last_status:String(d.status||'FAILURE')})}).catch(()=>{});
        res.statusCode=200;return res.end();
      }
      const r=await confirmPaid({orderId,txnId:d.transactionId||d.kashierOrderId||'',amount:d.amount,method:d.method||'',brand:d.card&&d.card.cardInfo&&d.card.cardInfo.cardBrand,last4:last4Of(d.card&&d.card.cardInfo&&d.card.cardInfo.maskedCard),source:'webhook'});
      console.error('kashier webhook result',orderId,JSON.stringify(r));res.statusCode=r.already?409:200;return res.end();
    }

    // ---- The customer comes back from Kashier (browser redirect) ----
    if(action==='return'&&req.method==='GET'){console.error('kashier return HIT',u.searchParams.get('paymentStatus')||'',u.searchParams.get('merchantOrderId')||'');
      const q=verifyReturn(u.search);
      if(!q){console.error('kashier return REJECTED: signature');return redirect(res,c.site+'/track?pay=unknown');}
      const orderId=String(q.merchantOrderId||'');
      const ok=String(q.paymentStatus||'').toUpperCase()==='SUCCESS';
      if(ok&&/^[0-9a-f-]{36}$/i.test(orderId)){
        await confirmPaid({orderId,txnId:q.transactionId||'',amount:q.amount,method:q.cardBrand?'card':'',brand:q.cardBrand||'',last4:last4Of(q.maskedCard),source:'return'}).catch(e=>console.error('return confirm',e.message));
      }
      return redirect(res,c.site+'/track?pay='+(ok?'ok':'failed'));
    }

    // ---- The customer asks for the payment link again (closed the Kashier page, payment failed...) ----
    if(action==='link'&&req.method==='POST'){
      if(!await rateLimit(req,res,'kashier_link',10,60*1000))return;
      const b=await readBody(req);
      const phone=String(b.phone||'').replace(/\D/g,'');
      const cust=await customerFromTokenStrict(req,phone).catch(()=>null);
      if(!cust)return fail(res,401,'ادخل من حسابك الأول');
      if(!(await require('./_onlinepay').enabled()))return fail(res,503,'الدفع الأونلاين متوقف مؤقتاً — جرّب بعد شوية');
      const o=await first(`orders?select=id,order_number,order_status,customer_id,kashier_amount,created_at&id=eq.${enc(String(b.order_id||''))}`).catch(()=>null);
      if(!o||String(o.customer_id)!==String(cust.id))return fail(res,404,'الطلب غير موجود');
      if(o.order_status!=='awaiting_payment')return fail(res,409,'الطلب ده مش مستني دفع');
      if(Date.now()-new Date(o.created_at).getTime()>c.expireMin*60000)return fail(res,410,'انتهت مهلة الدفع — اعمل الطلب من جديد');
      return json(res,200,{pay_url:buildPayUrl(o,o.kashier_amount)});
    }
    // ---- The customer cancels his OWN unpaid online order (wrong payment method / changed his mind) ----
    if(action==='cancel_unpaid'&&req.method==='POST'){
      if(!await rateLimit(req,res,'kashier_cancel',10,60*1000))return;
      const b=await readBody(req);
      const phone=String(b.phone||'').replace(/\D/g,'');
      const cust=await customerFromTokenStrict(req,phone).catch(()=>null);
      if(!cust)return fail(res,401,'ادخل من حسابك الأول');
      const o=await first(`orders?select=id,order_number,order_status,customer_id&id=eq.${enc(String(b.order_id||''))}`).catch(()=>null);
      if(!o||String(o.customer_id)!==String(cust.id))return fail(res,404,'الطلب غير موجود');
      if(o.order_status!=='awaiting_payment')return fail(res,409,'الطلب ده مش مستني دفع');
      const CB=require('./_cancelby'), OP=require('./_orderpoints');
      const got=await CB.patchCancelled(`orders?id=eq.${enc(o.id)}&order_status=eq.awaiting_payment`,{order_status:'cancelled',cancel_reason:'العميل لغى الطلب قبل الدفع'},'payment_expired','return=representation');
      if(!Array.isArray(got)||!got.length)return fail(res,409,'حالة الطلب اتغيّرت — حدّث الصفحة');
      await OP.reverseOrderPoints(o.id,{refundUsed:true}).catch(()=>{});
      await require('./_reviewrestore').restoreReviewDiscount(o.id);
      return json(res,200,{ok:true});
    }
    return fail(res,404,'Unknown action');
  }catch(e){
    try{require('./_monitor').report(e,req)}catch{}
    console.error(e);return fail(res,e.status||500,e.message||'Server error');
  }
}
module.exports=handler;
Object.assign(module.exports,{configured,buildPayUrl,orderHash,verifyWebhook,verifyReturn,confirmPaid,expireUnpaid,payLabel,fmtAmount,cfg});
