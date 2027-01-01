// دفع فرق التزويد أونلاين (أوردرات مجدولة). العميل بيدفع الأول، والأصناف بتتضاف بعد ما كاشير يأكد الدفع.
const L=require('./_lib'); const {sb,first}=L; const enc=encodeURIComponent;
const r2=x=>Math.round(Number(x||0)*100)/100;
const CASH_TAG='💵 الفرق كاش عند الاستلام';
function allowed(phone){const v=String(process.env.ADDON_PAY_PHONES||'').trim();if(!v)return false;if(v==='*')return true;return v.split(',').map(s=>s.trim()).includes(String(phone||''))}
async function canPay(){return require('./kashier').configured()&&await require('./_onlinepay').enabled()}
async function quote(o,payload){
  const r=await require('./_orderedit').applyOrderEdit(o.id,payload,{who:'customer',dry:true});
  if(r.err)return {err:r.err};
  const diff=r.paid_online!==undefined?Number(r.cash_due||0):Math.max(0,Number(r.total||0)-Number(o.total||0));
  return {diff:r2(diff)};
}
async function create(o,cust,payload,diff,kind){
  if(!await canPay())return {err:[503,'الدفع الأونلاين مش متاح دلوقتي — اختار كاش']};
  const since=new Date(Date.now()-15*60000).toISOString();
  const pend=await sb(`order_addons?select=id&order_id=eq.${enc(o.id)}&status=eq.awaiting_payment&created_at=gte.${enc(since)}&limit=5`).catch(()=>null);
  if(!Array.isArray(pend))return {err:[500,'شغّل ملف SQL بتاع دفع التزويد الأول']};
  if(pend.length>=3)return {err:[429,'عندك دفعات لسه مستنية — كمّل دفعها أو استنى شوية']};
  const rows=await sb('order_addons',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({order_id:o.id,customer_id:cust.id,payload,amount:diff,kind:kind||'sched'})});
  const a=rows[0];
  return {id:a.id,pay_url:require('./kashier').buildPayUrl({id:a.id,order_number:o.order_number},diff)};
}
async function alertStaff(o,title,body){
  try{await L.notifyNewOrder({id:o.id,orderNumber:o.order_number||'',branchId:o.branch_id,orderType:o.order_type,total:Number(o.total||0),titleOverride:title,bodyExtra:body})}catch(e){console.error('addon alert',e.message)}
}
const patchAddon=(id,where,body)=>sb(`order_addons?id=eq.${enc(id)}${where||''}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(body)});
// null = مش دفعة تزويد (الأوردر العادي يكمل زي ما هو)
async function tryConfirm(p){
  const id=String(p.orderId||''); if(!/^[0-9a-f-]{36}$/i.test(id))return null;
  const a=await first(`order_addons?select=*&id=eq.${enc(id)}`).catch(()=>null);
  if(!a)return null;
  const o=(await first(`orders?select=id,order_number,branch_id,order_type,total,order_status&id=eq.${enc(a.order_id)}`).catch(()=>null))||{id:a.order_id};
  const paid=Number(p.amount), due=Number(a.amount);
  const info={kashier_txn_id:p.txnId||null,pay_method:String(p.method||'')||null,paid_amount:Number.isFinite(paid)?paid:null};
  if(['applied','paid','paid_unapplied','mismatch','paid_late'].includes(a.status))return {code:409,already:true};
  if(a.status!=='awaiting_payment'){
    await patchAddon(a.id,'',Object.assign({status:'paid_late'},info)).catch(()=>{});
    await alertStaff(o,'MAXS — عميل دفع فرق تزويد بعد انتهاء المهلة','محتاج استرجاع '+paid+' ج');
    return {code:200,late:true};
  }
  if(!Number.isFinite(paid)||Math.abs(paid-due)>0.01){
    await patchAddon(a.id,'&status=eq.awaiting_payment',Object.assign({status:'mismatch'},info)).catch(()=>{});
    await alertStaff(o,'MAXS — مبلغ فرق تزويد مش مطابق','المدفوع '+paid+' ج والمطلوب '+due+' ج — راجع لوحة كاشير');
    return {code:200,mismatch:true};
  }
  const claimed=await patchAddon(a.id,'&status=eq.awaiting_payment',Object.assign({status:'paid',paid_at:new Date().toISOString()},info)).catch(()=>null);
  if(!Array.isArray(claimed)||!claimed.length)return {code:409,already:true};
  if(a.kind==='request')return await finishRequest(a,due);
  let r; try{r=await require('./_orderedit').applyOrderEdit(a.order_id,a.payload||{},{who:'customer'})}catch(e){r={err:[500,e.message]}}
  if(r.err){
    await patchAddon(a.id,'',{status:'paid_unapplied',error:String(r.err[1]||'').slice(0,300)}).catch(()=>{});
    await alertStaff(o,'MAXS — عميل دفع فرق تزويد والأصناف ما اتضافتش','استرجاع '+paid+' ج — '+String(r.err[1]||''));
    return {code:200,applied:false};
  }
  const fresh=(await first(`orders?select=notes&id=eq.${enc(a.order_id)}`).catch(()=>null))||{};
  let notes=String(fresh.notes||'').split('\n').filter(l=>!l.startsWith(CASH_TAG)).join('\n');
  const patch={};
  if(r.paid_online!==undefined){
    const newPaid=r2(Number(r.paid_online||0)+due), rest=r2(Math.max(0,Number(r.total||0)-newPaid));
    patch.deposit_amount=newPaid;
    if(rest>0)notes+='\n'+CASH_TAG+': '+rest+' ج (مدفوع أونلاين '+newPaid+' ج)';
  }
  patch.notes=(notes+'\n💳 فرق التزويد '+due+' ج اتدفع أونلاين').trim().slice(-1500);
  await sb(`orders?id=eq.${enc(a.order_id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)}).catch(e=>console.error('addon notes',e.message));
  await patchAddon(a.id,'',{status:'applied',applied_at:new Date().toISOString()}).catch(()=>{});
  try{
    if(typeof L.sendPush==='function'){
      const open=o.branch_id?await require('./_shifts').openShiftsFor(o.branch_id):[];
      const ids=[...new Set((open||[]).map(x=>x.staff_id).filter(Boolean))];
      const targets=(ids.length?[{kind:'staff',ids,url:'/staff/'}]:[]).concat([{kind:'callcenter',url:'/call-center/'}]);
      await Promise.race([L.sendPush(targets,{title:'MAXS — تزويد مدفوع أونلاين',body:'فرق '+due+' ج اتدفع أونلاين وأصناف اتضافت',tag:'order-addon-'+a.order_id,urgent:true,url:'/staff/'}),new Promise(x=>setTimeout(x,4000))]);
    }
  }catch(e){console.error('addon push',e.message)}
  return {code:200,confirmed:true};
}

// ---- المرحلة 2: الأوردر العادي. العميل بيدفع الأول، وبعدها الطلب بيروح للفرع (مكتوب عليه مدفوع أونلاين) ويوافق عليه زي الحالي ----
async function finishRequest(a,due){
  const OREQ=require('./_orderrequest');
  const o=await first(`orders?select=id,order_number,branch_id,order_type,order_status,subtotal,delivery_fee,discount,total&id=eq.${enc(a.order_id)}`).catch(()=>null);
  const fail=async why=>{
    await patchAddon(a.id,'',{status:'paid_unapplied',error:String(why).slice(0,300)}).catch(()=>{});
    await alertStaff(o||{id:a.order_id},'MAXS — عميل دفع فرق تزويد والطلب ما وصلش للفرع','استرجاع '+due+' ج — '+why);
    return {code:200,applied:false};
  };
  if(!o)return fail('الأوردر مش موجود');
  if(!OREQ.EDITABLE_BY_CUSTOMER.includes(o.order_status))return fail('حالة الأوردر اتغيرت ('+o.order_status+')');
  const built=await OREQ.buildItemsRequest(o,(a.payload&&a.payload.items)||[]);
  if(built.err)return fail(String(built.err[1]||'خطأ في الأصناف'));
  const row={order_id:o.id,branch_id:o.branch_id||null,customer_id:a.customer_id||null,text:(built.text+' — 💳 مدفوع أونلاين '+due+' ج').slice(0,500),status:'new'};
  const ext={kind:'items',payload:built.payload,preview:Object.assign({},built.preview,{paid_online:due})};
  try{await sb('order_requests',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(Object.assign({},row,ext))})}
  catch(e){try{await sb('order_requests',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)})}catch(e2){return fail('تعذّر تسجيل الطلب')}}
  try{
    const fresh=(await first(`orders?select=notes&id=eq.${enc(o.id)}`).catch(()=>null))||{};
    const notes=((fresh.notes?String(fresh.notes)+'\n':'')+'🔁 العميل طلب زيادة وفرقها '+due+' ج مدفوع أونلاين — مستنية موافقتك').slice(-1500);
    await sb(`orders?id=eq.${enc(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({notes})});
  }catch(e){console.error('addon req note',e.message)}
  await patchAddon(a.id,'',{status:'applied',applied_at:new Date().toISOString()}).catch(()=>{});
  try{
    if(typeof L.sendPush==='function'){
      const open=o.branch_id?await require('./_shifts').openShiftsFor(o.branch_id):[];
      const ids=[...new Set((open||[]).map(x=>x.staff_id).filter(Boolean))];
      const targets=(ids.length?[{kind:'staff',ids,url:'/staff/'}]:[]).concat([{kind:'callcenter',url:'/call-center/'}]);
      await Promise.race([L.sendPush(targets,{title:'MAXS — طلب زيادة مدفوع أونلاين',body:'فرق '+due+' ج اتدفع — وافق عليه',tag:'order-addon-'+o.id,urgent:true,url:'/staff/'}),new Promise(x=>setTimeout(x,4000))]);
    }
  }catch(e){console.error('addon req push',e.message)}
  return {code:200,confirmed:true};
}
// الفرع وافق على طلب مدفوع أونلاين: الفرق اتدفع فمفيش كاش، ونكتب ده في الملاحظات
async function markPaid(orderId,x,due){
  const fresh=(await first(`orders?select=notes&id=eq.${enc(orderId)}`).catch(()=>null))||{};
  let notes=String(fresh.notes||'').split('\n').filter(l=>!l.startsWith(CASH_TAG)).join('\n');
  const patch={};
  if(x.paid_online!==undefined){
    const newPaid=r2(Number(x.paid_online||0)+due), rest=r2(Math.max(0,Number(x.total||0)-newPaid));
    patch.deposit_amount=newPaid;
    if(rest>0)notes+='\n'+CASH_TAG+': '+rest+' ج (مدفوع أونلاين '+newPaid+' ج)';
  }
  patch.notes=(notes+'\n💳 فرق التزويد '+due+' ج اتدفع أونلاين').trim().slice(-1500);
  await sb(`orders?id=eq.${enc(orderId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)}).catch(e=>console.error('markPaid',e.message));
}
async function refundAlert(orderId,amount,why){
  const o=(await first(`orders?select=id,order_number,branch_id,order_type,total&id=eq.${enc(orderId)}`).catch(()=>null))||{id:orderId};
  await alertStaff(o,'MAXS — استرجاع '+amount+' ج لعميل',why+' — الاسترجاع من لوحة كاشير');
}
async function expire(){
  const before=new Date(Date.now()-20*60000).toISOString();
  await sb(`order_addons?status=eq.awaiting_payment&created_at=lt.${enc(before)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'expired'})});
}
module.exports={allowed,canPay,quote,create,tryConfirm,expire,markPaid,refundAlert};
