const {sendPush,notifyNewOrder,notifyOrderStatus,json,fail,sb,first,getState,rateLimit,limitHit,limitPeek,issueCustomerToken,customerFromToken,customerFromTokenStrict,hashCode,checkCode,tzParts,businessDay,isOpen,branchOpen,storageUpload,privateUpload}=require('./_lib');
const _INFLIGHT=new Set();   // phones with an order being saved right now (this instance): blocks double-tap twins
// Run work AFTER the response is sent. On Vercel the platform keeps the function alive for it (waitUntil); anywhere else returns false so the caller waits as before.
function _afterResponse(p){
  try{ p=Promise.resolve(p).catch(()=>{}); const c=globalThis[Symbol.for('@vercel/request-context')]; const ctx=c&&typeof c.get==='function'?c.get():null; if(ctx&&typeof ctx.waitUntil==='function'){ ctx.waitUntil(p); return true; } }catch(e){}
  return false;
}
const {passProblem}=require('./_passrules');
const {nextOrderNumber,orderNumberFilter,displayNumber}=require('./_ordernum');
const {applyOrderEdit,editMenu}=require('./_orderedit');
const OREQ=require('./_orderrequest');
const SCH=require('./_sched');const {priceItems,PriceError}=require('./_pricing');const DLV=require('./_delivery');
const KSH=require('./kashier');   // Kashier online payment (hash, pay link, confirmation)
// Phone number alone is enough to look an account up (owner decision), so full addresses are never returned to it:
// lookups get a short masked hint only, and the real address is used server-side when the customer taps "use saved address".
function maskAddress(a){
  a=String(a||'').trim(); if(!a)return '';
  let out='';
  for(const w of a.split(/\s+/)){ if((out+' '+w).trim().length>12&&out)break; out=(out+' '+w).trim(); if(out.length>=8)break; }
  return out.slice(0,14)+' ••••';
}
const MAX_ACTIVE_ORDERS=2;
// Scheduled order that is still not delivered (new / preparing / out for delivery): the nearest one by delivery time.
// A customer who wants to order again must first confirm he will receive it on time (checked on the server, not only in the UI).
async function pendingScheduled(customerId){
  if(!customerId)return null;
  const r=await sb(`orders?select=id,order_number,scheduled_for,branch_id,is_scheduled,order_status&customer_id=eq.${encodeURIComponent(customerId)}&is_scheduled=eq.true&order_status=in.(new,preparing,out_for_delivery)&order=scheduled_for.asc&limit=5`).catch(()=>[]);
  // Re-checked here too (cheap): only a real scheduled order that is still not delivered counts.
  const o=(Array.isArray(r)?r:[]).find(x=>x&&x.is_scheduled===true&&['new','preparing','out_for_delivery'].includes(x.order_status)&&x.scheduled_for); if(!o)return null;
  const br=o.branch_id?await first(`branches?select=name&id=eq.${encodeURIComponent(o.branch_id)}`).catch(()=>null):null;
  const n=(String(o.order_number||'').match(/(\d+)$/)||[])[1]||'';
  return {order_number:o.order_number,label:n?('#'+n):String(o.order_number||''),scheduled_for:o.scheduled_for,branch_name:br?.name||''};
}
const NEED_LOGIN_MSG='ادخل كلمة السر بتاعتك علشان تشوف نقطك';
const NEED_VERIFY_MSG='ادخل بكلمة السر من "حسابي" الأول علشان تستخدم نقطك أو خصم التقييم';
async function readBody(req){return await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)})}

// ---- Customer changes to his own SCHEDULED order (edit / add / change time / change area) ----
// Rules: only the device that owns the account (customer token), only a scheduled order that staff has not received yet (status new),
// and only until `edit_lock_min` (default 60) minutes before the delivery time. Everything is re-checked here, never trusted from the page.
const SCHED_ACTIONS=['sched_menu','sched_slots','sched_areas','sched_edit','sched_time','sched_area'];
const cairoTime=iso=>new Date(iso).toLocaleTimeString('ar-EG',{timeZone:'Africa/Cairo',hour:'numeric',minute:'2-digit'});
const cairoDay=iso=>new Date(iso).toLocaleDateString('ar-EG',{timeZone:'Africa/Cairo',weekday:'long',day:'numeric',month:'numeric'});
// Can this customer still change this order? -> {ok:true} or {ok:false,status,error}
function schedEditState(o,S,online,now){
  if(!o.is_scheduled||!o.scheduled_for)return {ok:false,status:400,error:'التعديل ده متاح للطلبات المجدولة بس'};
  if(o.order_status!=='new')return {ok:false,status:409,error:'الطلب اتستلم من الفرع — كلّم الكول سنتر لو محتاج تعدّل'};
  const lockAt=new Date(o.scheduled_for).getTime()-S.edit_lock_min*60000;
  if((now||Date.now())>=lockAt)return {ok:false,status:409,error:'التعديل اتقفل قبل المعاد بـ '+S.edit_lock_min+' دقيقة — كلّم الكول سنتر',locked:true};
  return {ok:true,lockAt:new Date(lockAt).toISOString(),online:!!online};
}
async function isOnlinePay(o){
  if(!o.payment_method_id)return false;
  const pm=await first(`payment_methods?select=type&id=eq.${encodeURIComponent(o.payment_method_id)}`).catch(()=>null);
  return String(pm&&pm.type)==='online';
}
async function loadOwnScheduled(req,res,settings,src){
  if(!await rateLimit(req,res,'orders_sched',30,10*60*1000))return null;
  const phone=String(src.phone||'').replace(/\D/g,''); const nd=(String(src.order_number||'').match(/\d+/)||[''])[0];
  if(!/^01[0125]\d{8}$/.test(phone)||!nd){fail(res,400,'رقم الطلب ورقم الموبايل مطلوبين');return null;}
  const c=await customerFromTokenStrict(req,phone);
  if(!c){json(res,401,{error:'ادخل بكلمة السر من \"حسابي\" في المنيو الأول علشان تعدّل طلبك',need_login:true});return null;}
  const o=await first(`orders?select=id,order_number,order_type,order_status,payment_status,payment_method_id,is_scheduled,scheduled_for,branch_id,area_id,address,notes,subtotal,delivery_fee,discount,total&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc`);
  if(!o){fail(res,404,'مفيش طلب بالبيانات دي');return null;}
  const S=SCH.getSettings(settings); const online=await isOnlinePay(o);
  const st=schedEditState(o,S,online); if(!st.ok){json(res,st.status,{error:st.error,locked:!!st.locked});return null;}
  return {c,o,S,online};
}
// Live (non-final) order of THIS logged-in customer, for the structured "add item / change area" requests. The server re-checks everything on accept.
async function loadOwnLive(req,res,src){
  if(!await rateLimit(req,res,'orders_req',30,10*60*1000))return null;
  const phone=String(src.phone||'').replace(/\D/g,''); const nd=(String(src.order_number||'').match(/\d+/)||[''])[0];
  if(!/^01[0125]\d{8}$/.test(phone)||!nd){fail(res,400,'رقم الطلب ورقم الموبايل مطلوبين');return null;}
  const c=await customerFromTokenStrict(req,phone);
  if(!c){json(res,401,{error:'ادخل بكلمة السر من "حسابي" في المنيو الأول علشان تبعت طلب على أوردرك',need_login:true});return null;}
  const o=await first(`orders?select=id,order_number,order_type,order_status,payment_status,payment_method_id,branch_id,area_id,notes,subtotal,delivery_fee,discount,total&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc`);
  if(!o){fail(res,404,'مفيش طلب بالبيانات دي');return null;}
  if(!OREQ.EDITABLE_BY_CUSTOMER.includes(o.order_status)){fail(res,409,o.order_status==='out_for_delivery'?'الطلب خرج للتوصيل — كلّم الكول سنتر لو محتاج تعديل':'الطلب مبقاش ينفع يتعدّل — كلّم الكول سنتر');return null;}
  return {c,o};
}
// Tell the staff on shift + the call center, and leave a line in the order notes (the staff screen shows the notes).
async function schedNotify(o,what,titleOverride){
  const label=displayNumber(o.order_number);
  const stamp=new Date().toLocaleTimeString('ar-EG',{timeZone:'Africa/Cairo',hour:'numeric',minute:'2-digit'});
  try{
    const fresh=await first(`orders?select=notes&id=eq.${encodeURIComponent(o.id)}`).catch(()=>null);
    const notes=(((fresh&&fresh.notes)?String(fresh.notes)+'\n':'')+'🔁 العميل '+what+' ('+stamp+')').slice(-1500);
    await sb(`orders?id=eq.${encodeURIComponent(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({notes})});
  }catch(e){console.error('sched note',e.message)}
  try{
    const open=o.branch_id?await require('./_shifts').openShiftsFor(o.branch_id):[];
    const ids=[...new Set((open||[]).map(x=>x.staff_id).filter(Boolean))];
    const targets=(ids.length?[{kind:'staff',ids,url:'/staff/'}]:[]).concat([{kind:'callcenter',url:'/call-center/'}]);
    await Promise.race([sendPush(targets,{title:titleOverride||('MAXS — تعديل على '+label+''),body:String(what).slice(0,90),tag:'order-sched-'+o.id,urgent:true,url:'/staff/'}),new Promise(r=>setTimeout(r,4000))]);
  }catch(e){console.error('sched push',e.message)}
}

// ---- Customer cancels his OWN order (owner rules) ----
// Normal order: only the first `cancel_normal_min` minutes after ordering. Scheduled order: until `cancel_sched_before_min` minutes before delivery.
// Both are read from the admin / call-center settings; the SERVER clock decides, the page only shows the button.
// The order must still be new / preparing (not out for delivery, not delivered). After `cancel_daily_limit` self-cancels in one business day the next order is refused.
function cancelState(o,S,now){
  now=now||Date.now();
  if(!['new','preparing'].includes(o.order_status))return {ok:false,status:409,error:'الطلب مبقاش ينفع يتلغي — كلّم خدمة العملاء'};
  if(o.is_scheduled&&o.scheduled_for){
    const win=Number(S.cancel_sched_before_min||0); if(win<=0)return {ok:false,status:409,error:'مفيش إلغاء للطلب المجدول — كلّم خدمة العملاء'};
    const until=new Date(o.scheduled_for).getTime()-win*60000;
    if(now>=until)return {ok:false,status:409,error:'وقت الإلغاء خلص (قبل المعاد بـ '+win+' دقيقة) — كلّم خدمة العملاء'};
    return {ok:true,until:new Date(until).toISOString()};
  }
  const win=Number(S.cancel_normal_min||0); if(win<=0)return {ok:false,status:409,error:'مفيش إلغاء للطلب — كلّم خدمة العملاء'};
  const until=new Date(o.created_at).getTime()+win*60000;
  if(now>=until)return {ok:false,status:409,error:'وقت الإلغاء ('+win+' دقايق من الطلب) خلص — كلّم خدمة العملاء'};
  return {ok:true,until:new Date(until).toISOString()};
}
// How many of this customer's orders were cancelled COMPLETELY in the current business day - whoever cancelled (customer / staff / call center). A rejected receipt is not counted.
// Removing or reducing items, adding items, changing area or time is NOT a cancel and is never counted. Old cancels with no stamp are not counted.
const COUNTED_CANCEL_BY=['customer','staff','callcenter'];   // a rejected receipt is NOT a cancel for this limit (e.g. customer sent 200 for a 250 order)
async function selfCancelsToday(customerId,settings){
  const {startISO}=businessDay(settings);
  const rows=await sb(`orders?select=id,cancelled_by,cancelled_at&customer_id=eq.${encodeURIComponent(customerId)}&cancelled_by=in.(${COUNTED_CANCEL_BY.join(',')})&cancelled_at=gte.${encodeURIComponent(startISO)}&limit=50`).catch(()=>[]);
  // re-checked here too: only rows that really are stamped full cancels from today count
  return (Array.isArray(rows)?rows:[]).filter(r=>r&&COUNTED_CANCEL_BY.includes(r.cancelled_by)&&r.cancelled_at&&new Date(r.cancelled_at)>=new Date(startISO)).length;
}
const CANCEL_LIMIT_MSG='وصلت للحد الأقصى للإلغاء النهاردة — تواصل مع خدمة العملاء';

module.exports=async function(req,res){
 let _inflightKey=null;   // set while this request is saving an order for that phone; always released in the finally below
 try{
  const action=new URL(req.url,'http://local').searchParams.get('action')||'status';
  const state=await getState({light:true,noMenu:true}); const settings=state.landing?.order_settings||{mode:'manual',manualOpen:true,schedule:[]};
  if(req.method==='GET' && action==='status') return json(res,200,{open:isOpen(settings),settings:(function(x){const c=Object.assign({},x);if(c.scheduling){c.scheduling=Object.assign({},c.scheduling);["vip_days","vip_amount","deposit_limit","deposit_by_branch","night_min_order","night_min_delivery","cancel_daily_limit"].forEach(k=>delete c.scheduling[k]);}return c;})(settings)});
  // Time slots a customer can pick for a scheduled order (public: only shows which slots are free/full, never the counts).
  if(req.method==='GET' && action==='slots'){
    if(!await rateLimit(req,res,'orders_slots',60,60*1000))return;
    let bid=new URL(req.url,'http://local').searchParams.get('branch_id')||'';
    if(DLV.isGroupId(bid)){const g=await DLV.groupById(bid);bid=g?g.current:'';}   // delivery group -> its current delivery branch
    if(!bid)return fail(res,400,'اختار الفرع');
    const br=await first(`branches?select=id,name,hours,active&id=eq.${encodeURIComponent(bid)}`);
    if(!br||br.active===false)return fail(res,404,'الفرع غير متاح');
    const S=SCH.getSettings(settings);
    if(!S.enabled)return json(res,200,{enabled:false,data:[]});
    const rows=await SCH.slotsFor(br,S);
    return json(res,200,{enabled:true,data:rows.map(x=>({time:x.time,label:x.label,date:x.date,full:!!x.full}))});
  }
  if(req.method==='GET' && action==='customer'){
    if(!await rateLimit(req,res,'orders_customer',30,60*1000))return;
    const phone=String(new URL(req.url,'http://local').searchParams.get('phone')||'').replace(/\D/g,'');
    if(!phone)return fail(res,400,'رقم العميل مطلوب');
    const c=await customerFromTokenStrict(req,phone);
    if(!c){
      const c0=/^01[0125]\d{8}$/.test(phone)?await first(`customers?select=id,pass_hash&phone=eq.${encodeURIComponent(phone)}`).catch(()=>null):null;
      return json(res,401,{error:NEED_LOGIN_MSG,need_login:true,need_verify:true,has_password:!!(c0&&c0.pass_hash)});
    }
    const os=await sb(`orders?select=id,order_number,total,order_status,created_at,rating&customer_id=eq.${encodeURIComponent(c.id)}&order=created_at.desc&limit=5`).catch(()=>sb(`orders?select=id,order_number,total,order_status,created_at&customer_id=eq.${encodeURIComponent(c.id)}&order=created_at.desc&limit=5`));
    // The account page lists only the last 5 orders; the lifetime totals (everything except cancelled orders) come from one light query.
    let stats={orders_count:0,total_spent:0};
    try{
      const all=await sb(`orders?select=total,order_status&customer_id=eq.${encodeURIComponent(c.id)}&limit=10000`);
      for(const r of (all||[])){ if(r.order_status==='cancelled')continue; stats.orders_count++; stats.total_spent+=Number(r.total||0); }
      stats.total_spent=Math.round(stats.total_spent*100)/100;
    }catch(e){}
    return json(res,200,{data:{customer:{name:c.name,phone:c.phone,points:Number(c.points||0)},orders:os,stats,token:issueCustomerToken(c)}});
  }
  if(req.method==='GET' && action==='customer_lookup'){
    if(!await rateLimit(req,res,'orders_lookup',30,60*1000))return;
    const phone=String(new URL(req.url,'http://local').searchParams.get('phone')||'').replace(/\D/g,'');
    if(!phone)return fail(res,400,'رقم العميل مطلوب');
    // Autofill only for the device that owns the customer token. Anyone else gets the same answer as "not found".
    const c=await customerFromToken(req,phone);
    if(!c)return json(res,200,{found:false,data:null});
    const last=(await sb(`orders?select=order_type,area_id,branch_id,address&customer_id=eq.${encodeURIComponent(c.id)}&order=created_at.desc&limit=1`))[0]||null;
    const lo=last?{order_type:last.order_type,area_id:last.area_id,branch_id:last.branch_id}:null;
    const hasAddr=!!String(c.saved_address||last?.address||'').trim();
    const pendingSched=await pendingScheduled(c.id);
    return json(res,200,{found:true,data:{name:c.name,has_password:!!c.pass_hash,has_saved_address:hasAddr,address_hint:hasAddr?maskAddress(c.saved_address||last?.address):'',last_order:lo,pending_sched:pendingSched}});
  }
  if(req.method==='GET' && action==='last_order_items'){
    if(!await rateLimit(req,res,'orders_reorder',20,60*1000))return;
    const phone=String(new URL(req.url,'http://local').searchParams.get('phone')||'').replace(/\D/g,'');
    if(!phone)return fail(res,400,'رقم الموبايل مطلوب');
    const c=await customerFromToken(req,phone);
    if(!c)return json(res,200,{data:null});
    const last=(await sb(`orders?select=id,order_number&customer_id=eq.${encodeURIComponent(c.id)}&order_status=not.in.(cancelled,awaiting_payment,awaiting_deposit,awaiting_approval)&order=created_at.desc&limit=1`))[0];
    if(!last)return json(res,200,{data:null});
    const items=await sb(`order_items?select=item_id,name_snapshot,size_snapshot,flavor_snapshot,qty&order_id=eq.${encodeURIComponent(last.id)}`).catch(()=>[]);
    return json(res,200,{data:{order_number:last.order_number,items}});
  }
  // Prove ownership on a new device: phone + a real order number + that order's total. Guessing is blocked per phone number.
  // ---- account password (protects points, discounts and saved data) ----
  const PASS_OK=p=>!passProblem(p); // min 6 + not easy to guess (api/_passrules.js); only used when a password is CREATED, never at login
  // Entry gate (name + phone + branch): saved here too, so a customer who browses and never orders still exists for the call center.
  // Only creates a missing customer (never edits an existing one's name/data) and never says whether the phone already existed.
  if(req.method==='POST' && action==='entry'){
    if(!await rateLimit(req,res,'orders_entry',120,10*60*1000))return;
    const b=await readBody(req);
    const phone=String(b.phone||'').replace(/\D/g,'');
    if(!/^01[0125]\d{8}$/.test(phone))return fail(res,400,'رقم الموبايل غير صحيح');
    const name=String(b.name||'').replace(/[\u0000-\u001f]+/g,' ').trim().slice(0,80);
    if(!name)return fail(res,400,'اكتب الاسم');
    let bid=String(b.branch_id||'');
    if(DLV.isGroupId(bid)){const g=await DLV.groupById(bid);bid=g?g.current:'';}
    const br=bid?await first(`branches?select=id&id=eq.${encodeURIComponent(bid)}`).catch(()=>null):null;
    const now=new Date().toISOString();
    try{
      const enc=encodeURIComponent(phone);
      let c=await first(`customers?select=id,entry_branch_id,visit_count&phone=eq.${enc}`).catch(()=>undefined);
      if(c===undefined)c=await first(`customers?select=id,entry_branch_id&phone=eq.${enc}`).catch(()=>null);   // visit_count column not added yet
      if(!c){
        const base={name,phone,entry_branch_id:br?br.id:null,source:'entry',last_seen_at:now};
        const post=body=>sb('customers',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(body)});
        try{ await post({...base,visit_count:1}); }
        catch(e){ try{ await post(base); } catch(e2){ await post({name,phone}); } }   // older column sets (2026-11-17 / 2026-11-20 SQL not run yet)
      }else{
        const p={last_seen_at:now}; if(!c.entry_branch_id&&br)p.entry_branch_id=br.id;
        if(c.visit_count!==undefined)p.visit_count=(Number(c.visit_count)||0)+1;   // every menu visit (a returning customer too)
        await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(p)}).catch(()=>{});
      }
    }catch(e){ console.error('entry',e.message); }
    return json(res,200,{ok:true});
  }
  if(req.method==='POST' && action==='login'){
    if(!await rateLimit(req,res,'orders_login',20,10*60*1000))return;
    const b=await readBody(req);
    const phone=String(b.phone||'').replace(/\D/g,'');
    if(!/^01[0125]\d{8}$/.test(phone)||!b.password)return fail(res,400,'اكتب رقم الموبايل وكلمة السر');
    const key='login_miss:'+phone, MAXMISS=5, WIN=15*60*1000;
    if(!await limitPeek(key,MAXMISS,WIN))return fail(res,429,'الدخول اتقفل مؤقتا بسبب '+MAXMISS+' محاولات غلط على نفس الرقم — جرب تاني بعد 15 دقيقة');
    const c=await first(`customers?select=*&phone=eq.${encodeURIComponent(phone)}`);
    if(!c||!c.pass_hash){
      // no account / no password yet: same counted miss for unknown numbers, but tell real accounts to set one
      if(!c){await limitHit(key,MAXMISS,WIN);return fail(res,401,'رقم الموبايل أو كلمة السر غلط');}
      return json(res,409,{error:'لسه معملتش كلمة سر لحسابك — اعملها الأول',need_set_password:true});
    }
    if(!checkCode(String(b.password),c.pass_hash)){
      await limitHit(key,MAXMISS,WIN);
      // for the call-center "accounts" screen (columns are optional: a missing column never breaks login)
      await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_fail_count:Number(c.pass_fail_count||0)+1,pass_last_fail_at:new Date().toISOString()})}).catch(()=>{});
      return fail(res,401,'رقم الموبايل أو كلمة السر غلط');
    }
    await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_fail_count:0,last_login_at:new Date().toISOString()})}).catch(()=>{});
    const token=issueCustomerToken(c);
    if(!token)return fail(res,500,'تعذر الدخول حاليًا');
    return json(res,200,{token,customer:{name:c.name,phone:c.phone,points:Number(c.points||0)}});
  }
  // Brand-new account (never ordered, no password yet): choose a password straight from "حسابي" / points — no order proof needed.
  // If the number already has orders, the old proof (order number + total) is still required so nobody can take over a real customer's points.
  if(req.method==='POST' && action==='create_password'){
    if(!await rateLimit(req,res,'orders_newpass',10,10*60*1000))return;
    const b=await readBody(req);
    const phone=String(b.phone||'').replace(/\D/g,'');
    if(!/^01[0125]\d{8}$/.test(phone))return fail(res,400,'رقم الموبايل غير صحيح');
    {const pp=passProblem(b.password);if(pp)return fail(res,400,pp);}
    const name=String(b.name||'').replace(/[\u0000-\u001f]+/g,' ').trim().slice(0,80)||'عميل';
    let c=await first(`customers?select=*&phone=eq.${encodeURIComponent(phone)}`);
    if(c&&c.pass_hash)return json(res,409,{error:'الرقم ده عنده كلمة سر بالفعل — ادخل بيها أو اختار \"نسيت كلمة السر\"',has_password:true});
    // عميل قديم من غير كلمة سر بيعملها على طول (من غير إثبات بطلب سابق). "نسيت كلمة السر" لحساب ليه كلمة سر لسه بيطلب الإثبات (set_password).
    const pass_hash=await hashCode(String(b.password));
    if(c){
      await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_hash})});
      await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_set_at:new Date().toISOString(),pass_fail_count:0})}).catch(()=>{});
    }else{
      const rows=await sb('customers',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({name,phone,pass_hash})});
      c=rows[0];
      await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_set_at:new Date().toISOString()})}).catch(()=>{});
    }
    const token=issueCustomerToken(c);
    if(!token)return fail(res,500,'تعذر الحفظ حاليًا');
    return json(res,200,{token,customer:{name:c.name,phone:c.phone,points:Number(c.points||0)}});
  }
  // First password for an existing account, or "forgot my password": prove you own the number with a real order (number + total).
  if(req.method==='POST' && action==='set_password'){
    if(!await rateLimit(req,res,'orders_setpass',10,10*60*1000))return;
    const b=await readBody(req);
    const phone=String(b.phone||'').replace(/\D/g,'');
    const nd=(String(b.order_number||'').match(/\d+/)||[''])[0];
    const total=Number(b.total);
    if(!/^01[0125]\d{8}$/.test(phone)||!nd||!Number.isFinite(total))return fail(res,400,'اكتب رقم الموبايل ورقم الطلب وإجمالي الطلب');
    {const pp=passProblem(b.password);if(pp)return fail(res,400,pp);}
    const key='verify_miss:'+phone, MAXMISS=5, WIN=60*60*1000;
    if(!await limitPeek(key,MAXMISS,WIN))return fail(res,429,'المحاولات اتقفلت مؤقتا بسبب محاولات غلط كتير على نفس الرقم — جرب تاني بعد ساعة');
    const c=await first(`customers?select=*&phone=eq.${encodeURIComponent(phone)}`);
    let ok=false;
    if(c){
      const os=await sb(`orders?select=total&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc&limit=50`).catch(()=>[]);
      ok=os.some(o=>Math.abs(Number(o.total||0)-total)<0.01);
    }
    if(!ok){await limitHit(key,MAXMISS,WIN);return fail(res,401,'البيانات دي مش مطابقة لأي طلب ليك');}
    const pass_hash=await hashCode(String(b.password));
    await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_hash})});
    await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_set_at:new Date().toISOString(),pass_fail_count:0})}).catch(()=>{});
    const token=issueCustomerToken(c);
    if(!token)return fail(res,500,'تعذر الحفظ حاليًا');
    return json(res,200,{token,customer:{name:c.name,phone:c.phone,points:Number(c.points||0)}});
  }
  if(action==='track_by_phone' && req.method==='GET'){
    if(!await rateLimit(req,res,'orders_track',30,60*1000))return;
    const qs=new URL(req.url,'http://local').searchParams;
    const phone=String(qs.get('phone')||'').replace(/\D/g,'');
    if(!/^01[0125]\d{8}$/.test(phone))return fail(res,400,'رقم الموبايل غير صحيح');
    const c=await customerFromToken(req,phone);
    if(!c)return json(res,200,{data:[]});   // unknown number: same answer as 'no orders today' (never asks for an order number)
    const {startISO}=businessDay(settings);
    const os=await sb(`orders?select=id,order_number,order_type,address,subtotal,delivery_fee,discount,total,payment_status,order_status,paid_amount,pay_kind,notes,created_at,preparing_started_at,out_for_delivery_at,delivered_at,branch_id,is_scheduled,scheduled_for,area_id,payment_method_id&customer_id=eq.${encodeURIComponent(c.id)}&or=(created_at.gte.${encodeURIComponent(startISO)},and(is_scheduled.eq.true,order_status.in.(new,preparing,out_for_delivery)))&order=created_at.desc&limit=20`);
    // One query for all items and one for all branch names (was 2 queries per order).
    const itemsBy={}, branchName={};
    if(os.length){
      const ids=os.map(o=>encodeURIComponent(o.id)).join(',');
      const its=await sb(`order_items?select=id,order_id,item_id,name_snapshot,price_snapshot,size_snapshot,flavor_snapshot,qty,total&order_id=in.(${ids})&limit=5000`).catch(()=>[]);
      for(const r of (its||[])){const {order_id,...rest}=r;(itemsBy[String(order_id)]=itemsBy[String(order_id)]||[]).push(rest)}
      const bids=[...new Set(os.map(o=>o.branch_id).filter(Boolean))].map(encodeURIComponent);
      if(bids.length){const brs=await sb(`branches?select=id,name&id=in.(${bids.join(',')})`).catch(()=>[]);for(const b of (brs||[]))branchName[String(b.id)]=b.name}
    }
    // Scheduled orders: tell the page whether THIS device may still change the order (owner token, status new, before the lock time).
    const owner=os.some(o=>o.is_scheduled)?await customerFromTokenStrict(req,phone):null;
    const S=SCH.getSettings(settings); const onlineIds=new Set();
    const pmIds=[...new Set(os.filter(o=>o.is_scheduled&&o.payment_method_id).map(o=>o.payment_method_id))];
    if(pmIds.length){const pms=await sb(`payment_methods?select=id,type&id=in.(${pmIds.map(encodeURIComponent).join(',')})`).catch(()=>[]);for(const p of (pms||[]))if(String(p.type)==='online')onlineIds.add(String(p.id));}
    const cancelOwner=os.length?await customerFromTokenStrict(req,phone):null;
    for(const o of os){
      o.items=itemsBy[String(o.id)]||[];
      {const cs=cancelState(o,S,Date.now()); o.cancel={owner:!!cancelOwner,can:!!(cancelOwner&&cs.ok),until:cs.ok?cs.until:null};}
      o.branch_name=o.branch_id?(branchName[String(o.branch_id)]||''):'';
      o.status=o.order_status;
      if(o.is_scheduled){
        const online=onlineIds.has(String(o.payment_method_id));
        const st=schedEditState(o,S,online);
        o.sched={owner:!!owner,can_edit:!!(owner&&st.ok),locked:!!st.locked,until:st.ok?st.lockAt:null,lock_min:S.edit_lock_min,online,can_change_area:o.order_type==='delivery'};
        // the full address goes back only to the device that owns the account (needed by the edit dialog); everyone else gets the masked one
        o.address=(owner&&st.ok)?o.address:maskAddress(o.address);
      }else o.address=maskAddress(o.address);
      delete o.payment_method_id;
    }
    if(os.length){ const rr=await sb(`orders?select=id,rating&id=in.(${os.map(o=>encodeURIComponent(o.id)).join(',')})`).catch(()=>[]); const rm=new Map((rr||[]).map(x=>[String(x.id),x.rating])); for(const o of os)o.rating=rm.has(String(o.id))?rm.get(String(o.id)):null; }
    // Branch messages (بند 5) + the reason a deposit transfer was rejected (shown in the cancel box). Both best-effort: missing SQL never breaks tracking.
    if(os.length){
      const BM=require('./_branchmsg'), oids=os.map(o=>o.id);
      const [msgs,drs]=await Promise.all([BM.listFor(oids),sb(`orders?select=id,deposit_reject_reason,deposit_status,deposit_amount,deposit_reason&id=in.(${oids.map(encodeURIComponent).join(',')})`).catch(()=>[])]);
      const drm=new Map((Array.isArray(drs)?drs:[]).map(x=>[String(x.id),x]));
      for(const o of os){o.messages=msgs[String(o.id)]||[];const dx=drm.get(String(o.id))||{};o.deposit_reject_reason=o.order_status==='cancelled'?String(dx.deposit_reject_reason||''):'';o.deposit_status=dx.deposit_status||'none';o.deposit_amount=Number(dx.deposit_amount||0);o.deposit_reason=dx.deposit_reason||null;}
    }
    return json(res,200,{data:os});
  }
  if(action==='track' && req.method==='GET'){
    if(!await rateLimit(req,res,'orders_track',30,60*1000))return;
    const qs=new URL(req.url,'http://local').searchParams;
    const rawNum=String(qs.get('order_number')||'').trim();
    const numDigits=(rawNum.match(/\d+/)||[''])[0];
    const orderNumber=numDigits?('Order '+Number(numDigits)):rawNum;
    const phone=String(qs.get('phone')||'').replace(/\D/g,'');
    if(!orderNumber || !/^01[0125]\d{8}$/.test(phone))return fail(res,400,'رقم الطلب ورقم الموبايل مطلوبين');
    // Order numbers are small and sequential, so wrong guesses are counted per phone number.
    const tkey='track_miss:'+phone;
    if(!await limitPeek(tkey,6,60*60*1000))return fail(res,429,'محاولات كتير — جرب بعد ساعة');
    const c=await first(`customers?select=id&phone=eq.${encodeURIComponent(phone)}`);
    if(!c){await limitHit(tkey,6,60*60*1000);return fail(res,404,'مفيش طلب بالبيانات دي');}
    const o=await first(`orders?select=id,order_number,order_type,address,subtotal,delivery_fee,discount,total,payment_status,order_status,notes,created_at,preparing_started_at,out_for_delivery_at,delivered_at,branch_id&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(rawNum)}&order=created_at.desc`);
    if(!o){await limitHit(tkey,6,60*60*1000);return fail(res,404,'مفيش طلب بالبيانات دي');}
    const items=await sb(`order_items?select=item_id,name_snapshot,price_snapshot,size_snapshot,flavor_snapshot,qty,total&order_id=eq.${encodeURIComponent(o.id)}`).catch(()=>[]);
    const branch=o.branch_id?await first(`branches?select=name&id=eq.${encodeURIComponent(o.branch_id)}`).catch(()=>null):null;
    return json(res,200,{data:{order_number:o.order_number,order_type:o.order_type,address:o.address,subtotal:o.subtotal,delivery_fee:o.delivery_fee,discount:o.discount,total:o.total,payment_status:o.payment_status,status:o.order_status,cancel_reason:o.order_status==='cancelled'?(o.notes||''):'',created_at:o.created_at,preparing_started_at:o.preparing_started_at,out_for_delivery_at:o.out_for_delivery_at,delivered_at:o.delivered_at,branch_name:branch?.name||'',rating:(await first(`orders?select=rating&id=eq.${encodeURIComponent(o.id)}`).catch(()=>null))?.rating??null,items:items.map(i=>({name:i.name_snapshot,size:i.size_snapshot,flavor:i.flavor_snapshot,qty:i.qty,total:i.total}))}});
  }
  if(SCHED_ACTIONS.includes(action)){
    const isGet=req.method==='GET';
    if(isGet!==(['sched_menu','sched_slots','sched_areas'].includes(action)))return fail(res,404,'Unknown action');
    const b=isGet?Object.fromEntries(new URL(req.url,'http://local').searchParams):await readBody(req);
    const L=await loadOwnScheduled(req,res,settings,b); if(!L)return;
    const {o,S,online}=L; const _cust=L.c;
    const branch=await first(`branches?select=id,name,active,hours&id=eq.${encodeURIComponent(o.branch_id)}`).catch(()=>null);
    if(action==='sched_menu'){ return json(res,200,{data:await editMenu(o.branch_id),online}); }   // online-paid orders may add items too (add-only is enforced in applyOrderEdit)
    if(action==='sched_areas'){
      const _zi=await DLV.zoneIds(o.branch_id);const rows=await sb(`delivery_areas?select=id,name,fee&branch_id=in.(${_zi.map(encodeURIComponent).join(',')})&active=eq.true&order=name.asc&limit=500`).catch(()=>[]);
      return json(res,200,{data:(rows||[]).map(a=>({id:a.id,name:a.name,fee:Number(a.fee||0),current:String(a.id)===String(o.area_id)})),online});
    }
    // time: same booking rules as a new scheduled order + same operating day as the current time
    const oldDay=branch?SCH.shiftDayOf(branch,o.scheduled_for):null;
    if(action==='sched_slots'){
      if(!branch)return fail(res,400,'الفرع غير موجود');
      const slots=await SCH.slotsFor(branch,S);
      const same=slots.filter(x=>(oldDay?x.date===oldDay:true)&&new Date(x.time).getTime()!==new Date(o.scheduled_for).getTime());
      return json(res,200,{data:same.map(x=>({time:x.time,date:x.date,full:!!x.full})),lock_min:S.edit_lock_min});
    }
    if(action==='sched_time'){
      if(!branch||branch.active===false)return fail(res,423,'الفرع متوقف حاليًا');
      const want=new Date(b.scheduled_for); if(isNaN(want))return fail(res,400,'وقت التسليم غير صحيح');
      if(want.getTime()===new Date(o.scheduled_for).getTime())return fail(res,400,'ده نفس الميعاد الحالي');
      const v=await SCH.validateSlot(branch,S,want.toISOString()); if(!v.ok)return fail(res,400,v.error);
      const slot=(await SCH.slotsFor(branch,S)).find(x=>new Date(x.time).getTime()===want.getTime());
      if(oldDay&&(!slot||slot.date!==oldDay))return fail(res,400,'الميعاد الجديد لازم يكون في نفس يوم التشغيل');
      // the write only goes through while staff still has not received the order
      const done=await sb(`orders?id=eq.${encodeURIComponent(o.id)}&order_status=eq.new`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({scheduled_for:want.toISOString()})});
      if(!Array.isArray(done)||!done.length)return fail(res,409,'الطلب اتستلم من الفرع — كلّم الكول سنتر لو محتاج تعدّل');
      await schedNotify(o,'غيّر الميعاد من '+cairoTime(o.scheduled_for)+' إلى '+cairoTime(want.toISOString())+' ('+cairoDay(want.toISOString())+')');
      return json(res,200,{ok:true,scheduled_for:want.toISOString()});
    }
    if(action==='sched_area'){
      if(o.order_type!=='delivery')return fail(res,400,'الطلب استلام من الفرع — مفيش منطقة توصيل');
      if(online)return fail(res,409,'الدفع أونلاين — كلّم الكول سنتر لتغيير المنطقة');
      const area=await first(`delivery_areas?select=id,name,fee,active,branch_id&id=eq.${encodeURIComponent(String(b.area_id||''))}`).catch(()=>null);
      if(!area)return fail(res,400,'منطقة التوصيل غير موجودة');
      if(area.active===false)return fail(res,423,'منطقة التوصيل متوقفة حاليًا');
      if(!await DLV.sameZone(area.branch_id,o.branch_id))return fail(res,400,'منطقة التوصيل لا تتبع فرع الطلب');
      if(String(area.id)===String(o.area_id))return fail(res,400,'دي نفس المنطقة الحالية');
      const fee=Number(area.fee||0), subtotal=Number(o.subtotal||0), disc=Math.min(Number(o.discount||0),subtotal), total=Math.max(0,subtotal+fee-disc);
      const patch={area_id:area.id,delivery_fee:fee,total};
      const addr=typeof b.address==='string'?b.address.trim().slice(0,300):''; if(addr)patch.address=addr;
      const done=await sb(`orders?id=eq.${encodeURIComponent(o.id)}&order_status=eq.new`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
      if(!Array.isArray(done)||!done.length)return fail(res,409,'الطلب اتستلم من الفرع — كلّم الكول سنتر لو محتاج تعدّل');
      await schedNotify(o,'غيّر المنطقة إلى '+area.name+' — التوصيل '+fee+' ج والإجمالي '+total+' ج');
      return json(res,200,{ok:true,delivery_fee:fee,total});
    }
    if(action==='sched_edit'){
      const items=Array.isArray(b.items)?b.items.slice(0,40):[];
      const addr=(o.order_type==='delivery'&&typeof b.address==='string')?b.address.trim().slice(0,300):'';
      if(!items.length&&!addr)return fail(res,400,'مفيش تعديل');
      const payload={}; if(items.length)payload.items=items; if(addr&&addr!==String(o.address||''))payload.address=addr;
      if(!Object.keys(payload).length)return fail(res,400,'مفيش تعديل');
      const _AP=require('./_addonpay');
      if(items.length&&(b.pay==='quote'||b.pay==='online')){
        if(!_AP.allowed(_cust&&_cust.phone)){
          if(b.pay==='quote')return json(res,200,{quote:true,diff:0,can_online:false});
          return fail(res,403,'الدفع الأونلاين للفرق مش متاح دلوقتي');
        }
        const q=await _AP.quote(o,payload); if(q.err)return fail(res,q.err[0],q.err[1]);
        if(b.pay==='quote')return json(res,200,{quote:true,diff:q.diff,can_online:q.diff>0&&await _AP.canPay()});
        if(!(q.diff>0))return fail(res,400,'مفيش فرق يتدفع');
        const mk=await _AP.create(o,_cust,payload,q.diff); if(mk.err)return fail(res,mk.err[0],mk.err[1]);
        return json(res,200,{pay_url:mk.pay_url,amount:q.diff});
      }
      const r=await applyOrderEdit(o.id,payload,{who:'customer'}); if(r.err)return fail(res,r.err[0],r.err[1]);
      await schedNotify(o,(items.length?'عدّل الأصناف — الإجمالي الجديد '+r.total+' ج'+(r.cash_due>0?' (الفرق '+r.cash_due+' ج كاش عند الاستلام)':''):'')+(items.length&&payload.address?' و':'')+(payload.address?'غيّر العنوان':''));
      return json(res,200,{ok:true,subtotal:r.subtotal,total:r.total,paid_online:r.paid_online,cash_due:r.cash_due});
    }
  }
  if(action==='customer_cancel' && req.method==='POST'){
    if(!await rateLimit(req,res,'orders_cancel',10,10*60*1000))return;
    const b=await readBody(req);
    const phone=String(b.phone||'').replace(/\D/g,''); const nd=(String(b.order_number||'').match(/\d+/)||[''])[0];
    if(!/^01[0125]\d{8}$/.test(phone)||!nd)return fail(res,400,'رقم الطلب ورقم الموبايل مطلوبين');
    // only the device logged in with the account password (same rule as editing)
    const c=await customerFromTokenStrict(req,phone);
    if(!c)return json(res,401,{error:'ادخل بكلمة السر من \"حسابي\" في المنيو الأول علشان تلغي طلبك',need_login:true});
    const o=await first(`orders?select=id,order_number,order_status,is_scheduled,scheduled_for,created_at,branch_id&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc`);
    if(!o)return fail(res,404,'مفيش طلب بالبيانات دي');
    const S=SCH.getSettings(settings); const cs=cancelState(o,S,Date.now());
    if(!cs.ok)return json(res,cs.status,{error:cs.error,expired:true});
    // written only while the order is STILL new / preparing, in the same command (if staff sent it out a moment ago nothing is written)
    const done=await sb(`orders?id=eq.${encodeURIComponent(o.id)}&order_status=in.(new,preparing)`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({order_status:'cancelled',cancelled_by:'customer',cancelled_at:new Date().toISOString(),notes:'العميل لغى الطلب بنفسه'})});
    if(!Array.isArray(done)||!done.length)return fail(res,409,'الطلب اتغيّر حالته — حدّث الصفحة وجرّب تاني');
    const pts=await require('./_orderpoints').reverseOrderPoints(o.id,{refundUsed:false}).catch(e=>{console.error('cancel points',e.message);return {revoked:0,refunded:0};});
    try{await require('./_reviewrestore').restoreReviewDiscount(o.id)}catch(e){console.error('cancel review',e.message)}
    try{ await notifyOrderStatus(o.id,'cancelled'); }catch(e){}
    await schedNotify(o,'لغى الطلب بنفسه','MAXS — العميل لغى '+displayNumber(o.order_number)+'');
    return json(res,200,{ok:true,points_revoked:pts.revoked});
  }
  if(action==='messages_read' && req.method==='POST'){
    if(!await rateLimit(req,res,'orders_msg_read',30,60*1000))return;
    const b=await readBody(req);
    const phone=String(b.phone||'').replace(/\D/g,''); const nd=(String(b.order_number||'').match(/\d+/)||[''])[0];
    if(!/^01[0125]\d{8}$/.test(phone)||!nd)return fail(res,400,'رقم الطلب ورقم الموبايل مطلوبين');
    const c=await customerFromToken(req,phone);
    if(!c)return json(res,200,{ok:true});
    const o=await first(`orders?select=id&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc`).catch(()=>null);
    if(o)await require('./_branchmsg').markRead(o.id);
    return json(res,200,{ok:true});
  }
  if((action==='req_menu'||action==='req_areas'||action==='req_branches') && req.method==='GET'){
    const b=Object.fromEntries(new URL(req.url,'http://local').searchParams);
    const L=await loadOwnLive(req,res,b); if(!L)return;
    const {o}=L;
    if(action==='req_menu')return json(res,200,{data:await OREQ.reqMenu(o.branch_id)});
    if(action==='req_branches'){
      if(o.order_type==='delivery')return fail(res,400,'تغيير الفرع للحجز بس');
      const brs=await sb(`branches?select=id,name&active=eq.true&order=name.asc&limit=100`).catch(()=>[]);
      return json(res,200,{data:(brs||[]).map(a=>({id:a.id,name:a.name,current:String(a.id)===String(o.branch_id)}))});
    }
    const _zi=await DLV.zoneIds(o.branch_id);const rows=await sb(`delivery_areas?select=id,name,fee&branch_id=in.(${_zi.map(encodeURIComponent).join(',')})&active=eq.true&order=name.asc&limit=500`).catch(()=>[]);
    return json(res,200,{data:(rows||[]).map(a=>({id:a.id,name:a.name,fee:Number(a.fee||0),current:String(a.id)===String(o.area_id)}))});
  }
  if(action==='edit_request' && req.method==='POST'){
    if(!await rateLimit(req,res,'orders_edit_req',10,10*60*1000))return;
    const b=await readBody(req);
    const kind=['items','area','branch'].includes(String(b.kind))?String(b.kind):'text';     // text = طلب مكتوب (زي زمان) | items = صنف/عرض | area = منطقة
    const phone=String(b.phone||'').replace(/\D/g,''); const nd=(String(b.order_number||'').match(/\d+/)||[''])[0];
    const comment=String(b.text||'').replace(/\s+/g,' ').trim().slice(0,300);
    if(!/^01[0125]\d{8}$/.test(phone)||!nd)return fail(res,400,'رقم الطلب ورقم الموبايل مطلوبين');
    if(kind==='text'&&comment.length<3)return fail(res,400,'اكتب التعديل أو الإضافة اللي عايزها');
    // Only the device that is logged in to this account (customer token from the password) may send a request.
    // Phone + order number alone is NOT enough: whoever knows a number must not be able to write on someone else's order.
    const c=await customerFromTokenStrict(req,phone);
    if(!c)return json(res,401,{error:'ادخل بكلمة السر من \"حسابي\" في المنيو الأول علشان تبعت طلب على أوردرك',need_login:true});
    const o=await first(`orders?select=id,order_number,order_status,notes,branch_id,order_type,area_id,subtotal,delivery_fee,discount,total,payment_status,payment_method_id&customer_id=eq.${encodeURIComponent(c.id)}&${orderNumberFilter(nd)}&order=created_at.desc`);
    if(!o)return fail(res,404,'مفيش طلب بالبيانات دي');
    if(!OREQ.EDITABLE_BY_CUSTOMER.includes(o.order_status))return fail(res,409,o.order_status==='out_for_delivery'?'الطلب خرج للتوصيل — كلّم الكول سنتر لو محتاج تعديل':'الطلب مبقاش ينفع يتعدّل — كلّم الكول سنتر');
    let text=comment, extra=null;
    if(kind!=='text'){
      // The customer only CHOOSES. Prices / fees / totals are computed here from the database; nothing changes on the order until the branch accepts.
      const built=kind==='items'?await OREQ.buildItemsRequest(o,b.items):kind==='branch'?await OREQ.buildBranchRequest(o,b.branch_id):await OREQ.buildAreaRequest(o,b.area_id,b.address);
      if(built.err)return fail(res,built.err[0],built.err[1]);
    if(kind==='items'&&(b.pay==='quote'||b.pay==='online')){
      const _AP=require('./_addonpay');
      if(!_AP.allowed(c.phone)){
        if(b.pay==='quote')return json(res,200,{quote:true,diff:0,can_online:false});
        return fail(res,403,'الدفع الأونلاين للفرق مش متاح دلوقتي');
      }
      const diff=Math.round((Number(built.preview.new_total)-Number(built.preview.old_total))*100)/100;
      if(b.pay==='quote')return json(res,200,{quote:true,diff,can_online:diff>0&&await _AP.canPay()});
      if(!(diff>0))return fail(res,400,'مفيش فرق يتدفع');
      const mk=await _AP.create({id:o.id,order_number:o.order_number},c,{items:built.payload.items},diff,'request');
      if(mk.err)return fail(res,mk.err[0],mk.err[1]);
      return json(res,200,{pay_url:mk.pay_url,amount:diff});
    }
    
      text=built.text+(comment?' — '+comment:'');
      extra={kind,payload:built.payload,preview:built.preview};
      const pend=await sb(`order_requests?select=id&order_id=eq.${encodeURIComponent(o.id)}&status=eq.new&limit=10`).catch(()=>null);
      if(Array.isArray(pend)&&pend.length>=5)return fail(res,429,'عندك طلبات لسه مستنية ردّ الفرع — استنى الرد الأول');
    }
    // Saved as its own row (the staff / call-center notification screen reads this table). Best-effort: if the SQL was not run yet the row is saved
    // as plain text (the staff does it by hand) and the line in the order notes below still reaches them, so the customer is never blocked.
    const row={order_id:o.id,branch_id:o.branch_id||null,customer_id:c.id,text,status:'new'};
    try{ await sb('order_requests',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(extra?{...row,...extra}:row)}); }
    catch(e){
      console.error('order_requests insert',e.message);
      if(extra){ try{ await sb('order_requests',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)}); }catch(e2){ console.error('order_requests insert (plain)',e2.message); } }
    }
    const stamp=new Date().toLocaleTimeString('ar-EG',{timeZone:'Africa/Cairo',hour:'numeric',minute:'2-digit'});
    const notes=((o.notes?String(o.notes)+'\n':'')+'✏️ طلب تعديل من العميل ('+stamp+'): '+text).slice(-1500);
    await sb(`orders?id=eq.${encodeURIComponent(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({notes})});
    try{
      const open=o.branch_id?await require('./_shifts').openShiftsFor(o.branch_id):[];
      const ids=[...new Set((open||[]).map(x=>x.staff_id).filter(Boolean))];
      const targets=(ids.length?[{kind:'staff',ids,url:'/staff/'}]:[]).concat([{kind:'callcenter',url:'/call-center/'}]);
      await Promise.race([sendPush(targets,{title:'MAXS — طلب تعديل على '+o.order_number+'',body:text.slice(0,90),tag:'order-edit-'+o.id,urgent:true,url:'/staff/'}),new Promise(r=>setTimeout(r,4000))]);
    }catch(e){console.error('edit_request push',e.message)}
    return json(res,200,{ok:true,preview:extra?extra.preview:undefined});
  }
  async function _turnstileOk(req){
    const sec=process.env.TURNSTILE_SECRET; if(!sec) return true;
    const tok=String(req.headers['x-turnstile-token']||''); if(!tok||tok.length>2048) return false;
    try{
      const ip=String(req.headers['cf-connecting-ip']||'');
      const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({secret:sec,response:tok,remoteip:ip}),signal:AbortSignal.timeout(5000)});
      const d=await r.json(); return d.success===true;
    }catch(e){console.error('turnstile',e.message); return false;}
  }
  if(action!=='create'||req.method!=='POST') return fail(res,404,'Unknown action');
  const _T=require('./_lib').stopwatch('orders_create');
  if(!await rateLimit(req,res,'orders_create',10,60*1000))return;
  if(!await _turnstileOk(req))return fail(res,403,'تعذر التحقق، حدّث الصفحة وحاول تاني');
  const b=await readBody(req);
  // Scheduled order = the customer picked a delivery time (validated against the branch slots + capacity below).
  const isScheduled=!!b.scheduled_for;
  // Normal order: site must be open right now. Scheduled order: only a manual "closed" switch blocks it (the slot itself is checked against branch hours).
  if(isScheduled ? (settings.mode!=='schedule' && settings.manualOpen===false) : !isOpen(settings)) return fail(res,423,'الموقع مغلق حاليًا ولا يستقبل طلبات');
  const phone=String(b.customer?.phone||b.phone||'').replace(/\D/g,''); const name=String(b.customer?.name||b.name||'').trim();
  const orderType=String(b.order_type||'delivery');
  let branchId=b.branch_id||b.customer?.branchId||null; const areaId=b.area_id||b.customer?.areaId||null;
  // Delivery group ("كفر الشيخ" = الخليفه + الجامعه): the customer never picks a branch for delivery. The server picks the real branch:
  // the current delivery branch if it can serve the whole cart and is open, otherwise the other one.
  if(DLV.isGroupId(branchId)){
    const g=await DLV.groupById(branchId);
    if(!g)return fail(res,400,'الفرع غير موجود');
    if(orderType!=='delivery')return fail(res,400,'اختار فرع الاستلام (الخليفه أو الجامعه)');
    let _pref=null; if(areaId){ const _ar=await first(`delivery_areas?select=route_branch_id&id=eq.${encodeURIComponent(String(areaId))}`).catch(()=>null); _pref=_ar&&_ar.route_branch_id||null; }   // منطقة محوّلة لفرع معيّن
    try{ branchId=(await DLV.routeDelivery(g,Array.isArray(b.items)?b.items:[],isScheduled,_pref)).branchId; }
    catch(e){ if(e instanceof PriceError)return fail(res,e.status,e.message); throw e; }
  }
  let address=String(b.address||b.customer?.address||'').trim();
  // ---- SPEED: start every independent lookup NOW so they overlap instead of running one after the other (each is one network round-trip to Supabase). ----
  // _safe never rejects: the error is kept and re-thrown by _un at the exact place the old code awaited it, so every error path behaves as before.
  const _safe=p=>Promise.resolve(p).then(v=>({v}),e=>({e}));
  const _un=r=>{ if(r.e) throw r.e; return r.v; };
  const _phoneOk=/^01[0125]\d{8}$/.test(phone);
  // one order in flight per phone on this instance: a double tap / retry while the first is still being saved is refused instead of creating a twin
  if(_phoneOk){ if(_INFLIGHT.has(phone)) return json(res,429,{error:'طلبك لسه بيتبعت — استنى ثواني'}); _INFLIGHT.add(phone); _inflightKey=phone; }
  const _pf={
    cust:_phoneOk?_safe(first(`customers?select=*&phone=eq.${encodeURIComponent(phone)}`)):null,
    branch:branchId?_safe(first(`branches?select=id,name,active,hours,pickup_paused&id=eq.${encodeURIComponent(branchId)}`)):null,
    busy:branchId?first(`branches?select=busy&id=eq.${encodeURIComponent(branchId)}`).catch(()=>null):null,
    area:(orderType==='delivery'&&areaId)?_safe(first(`delivery_areas?select=*&id=eq.${encodeURIComponent(areaId)}`)):null,
    pay:b.payment_method_id?_safe(first(`payment_methods?select=*&id=eq.${encodeURIComponent(b.payment_method_id)}`)):null,
    owner:_phoneOk?_safe(customerFromTokenStrict(req,phone)):null,
  };
  _pf.pend=_pf.cust?_pf.cust.then(r=>(r.e||!r.v)?{v:null}:_safe(pendingScheduled(r.v.id))):null;
  // "Use my saved address": the browser never sees the full address, so it asks the server to use the stored one.
  if(orderType==='delivery' && !address && b.use_saved_address && /^01[0125]\d{8}$/.test(phone)){
    const c0=_pf.cust?await _pf.cust.then(r=>r.e?null:r.v):null;
    address=String(c0?.saved_address||'').trim();
    if(!address&&c0){const lo=await first(`orders?select=address&customer_id=eq.${encodeURIComponent(c0.id)}&address=not.is.null&order=created_at.desc`).catch(()=>null);address=String(lo?.address||'').trim();}
  }
  let items=Array.isArray(b.items)?b.items:[];
  if(!name || !/^01[0125]\d{8}$/.test(phone))return fail(res,400,'الاسم ورقم الموبايل صحيحين ومطلوبين');
  if(!branchId)return fail(res,400,'اختار الفرع');
  // Customer has a scheduled order not delivered yet: any new order (normal or scheduled) needs his confirmation that he will receive it on time.
  { const c0=_pf.cust?await _pf.cust.then(r=>r.e?null:r.v):null;
    const ps=c0?_un(await _pf.pend):null;
    if(ps && b.confirm_scheduled!==true)return json(res,409,{error:'عندك طلب مجدول '+ps.label+' لسه ماتسلمش — أكّد إنك هتستلمه في معاده قبل ما تطلب تاني',need_sched_confirm:true,pending_sched:ps}); }
  const branch=_un(await _pf.branch);
  if(!branch)return fail(res,400,'الفرع غير موجود');
  if(orderType==='pickup'&&branch.pickup_paused===true)return fail(res,423,'الحجز متوقف مؤقتًا في الفرع ده — اختار فرع تاني أو اطلب توصيل');{ const bz=await _pf.busy; if(bz&&bz.busy===true)return fail(res,423,'الفرع مشغول الآن ومش بيستقبل طلبات دلوقتي'); }
  let schedWhen=null;
  if(isScheduled){
    if(branch.active===false)return fail(res,423,'الفرع متوقف حاليًا');
    const S=SCH.getSettings(settings);
    const v=await SCH.validateSlot(branch,S,b.scheduled_for); if(!v.ok)return fail(res,400,v.error);
    schedWhen=v.when;
  }else{
    if(!branchOpen(branch))return fail(res,423,'الفرع مغلق حاليًا خارج مواعيد العمل');
    await require('./_shifts').sweepShifts({force:true}).catch(()=>{});
    const openShift=(await require('./_shifts').openShiftsFor(branchId,{noBreak:true}))[0];
    if(!openShift)return fail(res,423,'الفرع مقفول حاليًا — لا يوجد موظف متاح لاستقبال الطلبات دلوقتي');
  }
  if(!items.length)return fail(res,400,'السلة فاضية');
  const _priceP=_safe(priceItems(items,branchId,{requireChoice:true}));   // prices/availability from the DB: independent of area, payment and receipt, so it runs alongside them
  if(orderType!=='pickup' && orderType!=='delivery')return fail(res,400,'نوع الطلب غير صحيح');
  if(orderType==='delivery' && !address)return fail(res,400,b.use_saved_address?'مفيش عنوان مسجل — اكتب العنوان':'العنوان مطلوب للتوصيل');
  let area=null;
  if(orderType==='delivery'){
    if(!areaId)return fail(res,400,'اختار منطقة التوصيل');
    area=_un(await _pf.area);
    if(!area)return fail(res,400,'منطقة التوصيل غير موجودة');
    if(area.active===false)return fail(res,423,'منطقة التوصيل متوقفة حاليًا');
    if(!await DLV.sameZone(area.branch_id,branchId))return fail(res,400,'منطقة التوصيل لا تتبع الفرع المختار');
  }
  const paymentId=b.payment_method_id||null;
  if(!paymentId)return fail(res,400,'اختار طريقة الدفع');
  const payment=_un(await _pf.pay);
  if(!payment)return fail(res,400,'طريقة الدفع غير موجودة');
  if(payment.active===false)return fail(res,423,'طريقة الدفع متوقفة حاليًا');
  const isOnlinePay=String(payment.type)==='online';
  let _payBlockKind=null;
  {
    const CB=require('./_codblock'); const c0=_pf.cust?await _pf.cust.then(r=>r.e?null:r.v):null;
    const kd=_payBlockKind=await CB.kind([phone,b.phone2,c0&&c0.phone2]);if(kd&&(kd==='both'||(kd==='online')===isOnlinePay))return fail(res,423,CB.MSG[kd]);
  }
  // Receipt must be a small JPG/PNG/WEBP data-URL (the browser compresses it); anything else is rejected.
  let receipt=null, _rcptP=null;
  // Online payment = Kashier (api/kashier.js): no receipt photo any more. The order waits (hidden from staff) until Kashier confirms.
  if(isOnlinePay && !(await require('./_onlinepay').enabled()))return fail(res,503,'الدفع الأونلاين متوقف مؤقتاً — اختار كاش');
  if(isOnlinePay && !KSH.configured())return fail(res,503,'الدفع الأونلاين مش متاح دلوقتي — اختار كاش أو جرّب بعد شوية');

  // Never trust prices or availability coming from the browser/localStorage (shared with the call-center scheduled orders).
  let subtotal=0, noteBlocked=false;
  try{ const p=_un(await _priceP); subtotal=p.subtotal; items=p.lines; noteBlocked=!!p.noteBlocked; }
  catch(e){ if(e instanceof PriceError)return fail(res,e.status,e.message); throw e; }
  // Rejected (not silently dropped): a note like "من غير مكسرات" must never be lost without the customer knowing.
  if(noteBlocked&&String(b.notes||'').trim())return fail(res,423,'الملاحظات متوقفة لبعض الأصناف في طلبك — شيل الملاحظة وكمّل');
  if(_rcptP) await _rcptP;   // receipt upload started above, finished while the prices loaded
  const existing=_un(await _pf.cust);
  // Idempotency (supabase/2026-10-26_order_request_key.sql): the menu sends one request_key per order attempt. If an order with this key already
  // exists for THIS customer (a retry after a slow network, a double tap that got through on another server instance), answer with that order
  // instead of creating a second one. A customer can never read someone else's order this way: the order must belong to him.
  const reqKey=/^[A-Za-z0-9_-]{8,64}$/.test(String(b.request_key||''))?String(b.request_key):null; let useKey=!!reqKey;
  const dupAnswer=async(customerId)=>{
    if(!reqKey||!customerId)return null;
    const o=await first(`orders?select=id,order_number,subtotal,delivery_fee,discount,total,order_status,payment_status,deposit_amount,kashier_amount,scheduled_for,is_scheduled,customer_id&request_key=eq.${encodeURIComponent(reqKey)}`).catch(()=>null);
    if(!o||String(o.customer_id)!==String(customerId))return null;
    await json(res,200,{data:{id:o.id,order_number:o.order_number,subtotal:o.subtotal,delivery_fee:o.delivery_fee,discount:o.discount,total:o.total,status:o.order_status,payment_status:o.payment_status,awaiting_payment:o.order_status==='awaiting_payment',pay_url:o.order_status==='awaiting_payment'?(()=>{try{return KSH.buildPayUrl(o,o.kashier_amount)}catch(e){return null}})():null,awaiting_deposit:o.order_status==='awaiting_deposit',awaiting_approval:o.order_status==='awaiting_approval',deposit_amount:Number(o.deposit_amount||0),scheduled_for:o.is_scheduled?o.scheduled_for:null,points_used:0,points_earned:0,points_balance:null,customer_token:null,duplicate:true}});return true;
  };
  if(existing){ const dr=await dupAnswer(existing.id); if(dr)return dr; }
  const _actP=existing?sb(`orders?select=id,is_scheduled,created_at&customer_id=eq.${encodeURIComponent(existing.id)}&order_status=in.(new,preparing,out_for_delivery)&limit=50`).catch(()=>[]):null;
  const _cancP=(existing&&!isOnlinePay)?selfCancelsToday(existing.id,settings).catch(()=>0):null;   // used by the deposit rule below, fetched alongside
  // Max 2 active orders per phone number: new / preparing / out_for_delivery (scheduled ones count until they are delivered).
  // A normal (not scheduled) order that is still "new" after 12 hours is stale (staff forgot it) and never locks the customer out.
  if(existing){
    const act=await _actP;
    const live=(Array.isArray(act)?act:[]).filter(o=>o.is_scheduled||(Date.now()-new Date(o.created_at||0).getTime())<12*3600*1000).length;
    if(live>=MAX_ACTIVE_ORDERS)return json(res,409,{error:'عندك '+MAX_ACTIVE_ORDERS+' طلبات قيد التنفيذ دلوقتي — استنى لما واحد منهم يوصلك وبعدين اطلب تاني',too_many_active:true});
  }
  // Daily cancel limit: after N full cancels (by the customer, staff or call center) in the same business day, the next order is refused.
  // A rejected receipt / rejected deposit is not a cancel for this limit; neither is editing the items.
  if(existing){
    const lim=Number(SCH.getSettings(settings).cancel_daily_limit||0);
    // (اتغيّرت: مبقاش رفض. بعد lim إلغاءات في نفس اليوم الأوردر اللي بعدهم لازم ديبوزت — بيتقيّم تحت في DEPO.evaluate)
    void lim;
  }
  // Every new customer must protect his points with a password from the very first order.
  if(!existing||!existing.pass_hash){const pp=passProblem(b.password);if(pp)return json(res,400,{error:(typeof b.password==='string'&&b.password)?pp:'اعمل كلمة سر لحسابك (6 حروف أو أرقام على الأقل) علشان نقاطك تتأمن',need_password:true});}
  // Only the device that owns this customer (token) may spend its points/discounts or edit its saved data.
  const owner=_un(await _pf.owner);
  const verified=!!(existing && owner && String(owner.id)===String(existing.id));
  // Real points check: the client can never be trusted to say "give me X EGP off" —
  // it must say "use N points", and we look up the real balance ourselves.
  const loyalty=state.loyalty||{};
  const discountType=String(b.discount_type||'none');
  let discount=0, pointsUsed=0, reviewId=null;
  if(_payBlockKind&&((discountType==='points'&&Math.floor(Number(b.points_used||0))>0)||discountType==='review'))return fail(res,423,'الخصومات واستخدام النقط غير متاحة على حسابك حالياً');
  if(discountType==='points'){
    pointsUsed=Math.floor(Number(b.points_used||0));
    if(!Number.isFinite(pointsUsed)||pointsUsed<0)return fail(res,400,'عدد النقط غير صحيح');
    if(pointsUsed>0){
      if(!verified)return json(res,401,{error:NEED_VERIFY_MSG,need_verify:true});
      if(!loyalty.enabled)return fail(res,400,'نظام النقط متوقف حاليًا');
      const balance=Number(existing?.points||0);
      if(pointsUsed>balance)return fail(res,400,'رصيد النقط غير كافي');
      if(Number(loyalty.minRedeem||0)>0 && pointsUsed<Number(loyalty.minRedeem))return fail(res,400,`أقل عدد نقط للاستخدام ${loyalty.minRedeem} نقطة`);
      const pointValue=Number(loyalty.pointValue||0);
      const maxByPercent=loyalty.maxPercent!=null?Math.floor(subtotal*Number(loyalty.maxPercent||0)/100):subtotal;
      discount=Math.max(0,Math.min(Math.round(pointsUsed*pointValue),subtotal,maxByPercent));
    }
  } else if(discountType==='review'){
    if(!verified)return json(res,401,{error:NEED_VERIFY_MSG,need_verify:true});
    // Same fix as points: never trust a discount amount from the browser. Look up the
    // customer's real approved-and-unused review record and price the discount from
    // what was actually recorded when staff approved it.
    const rv=await first(`google_reviews?select=*&phone=eq.${encodeURIComponent(phone)}&status=eq.approved&used=eq.false&order=created_at.asc`);
    if(!rv)return fail(res,400,'لا يوجد خصم تقييم متاح لهذا الرقم');
    const dv=Number(rv.discount_value||0);
    const raw=String(rv.discount_type)==='percent'?Math.round(subtotal*dv/100):dv;
    discount=Math.max(0,Math.min(Number.isFinite(raw)?raw:0,subtotal));
    reviewId=rv.id;
  }
  const deliveryFee=orderType==='pickup'?0:Number(area?.fee||0);
  const total=Math.max(0,subtotal+deliveryFee-discount);
  // ---- Deposit for CASH orders (api/_deposit.js). Online orders keep their own receipt flow. Refusing here is safe: no points / review discount are touched yet. ----
  const DEPO=require('./_deposit'); let dep=null;
  if(!isOnlinePay){
    const cancelsToday=_cancP?await _cancP:0;
    const ev=await DEPO.evaluate({settings,branchId,customerId:existing?existing.id:null,total,deliveryFee,when:isScheduled?schedWhen:new Date(),cancelsToday});
    if(ev.needDeposit){
      const p=await DEPO.parseDeposit(b.deposit,total);
      if(p.none)return json(res,409,{error:DEPO.needMsg(ev),need_deposit:true,deposit_reason:ev.primary,deposit_reasons:ev.reasons,total});
      if(p.err)return fail(res,p.err[0],p.err[1]);
      if(!KSH.configured())return fail(res,503,'الدفع الأونلاين مش متاح دلوقتي — كلّم الكول سنتر');
      // the deposit is paid online through Kashier now: the order stays hidden until Kashier confirms the amount
      dep={reason:ev.primary,amount:p.amount,method:null,receipt:null,status:'awaiting_payment'};
    }else if(ev.waiver){ dep={reason:'vip_waiver',amount:0,status:'awaiting_approval'}; }
    // waiting orders are not counted in the 2-active-orders limit, so they get their own small cap (no flood of unreviewed orders)
    if(dep&&existing&&await DEPO.waitingCount(existing.id)>=MAX_ACTIVE_ORDERS)return json(res,409,{error:'عندك '+MAX_ACTIVE_ORDERS+' طلبات مستنية مراجعة الفرع — استنى الرد عليهم الأول',too_many_waiting:true});
  }
  // Orders waiting for the customer's online payment are not counted in the 2-active-orders limit either: small cap, so unpaid orders can't pile up.
  const needsPay=isOnlinePay||!!(dep&&dep.status==='awaiting_payment');
  if(needsPay&&existing){
    const nWait=await sb(`orders?select=id&customer_id=eq.${encodeURIComponent(existing.id)}&order_status=eq.awaiting_payment&limit=10`).catch(()=>[]);
    if(Array.isArray(nWait)&&nWait.length>=MAX_ACTIVE_ORDERS)return json(res,409,{error:'عندك '+MAX_ACTIVE_ORDERS+' طلبات مستنية الدفع — ادفعهم أو استنى لما يتلغوا الأول',too_many_unpaid:true});
  }
  const dueOnline=isOnlinePay?total:(dep&&dep.status==='awaiting_payment'?dep.amount:0);
  // Points are changed with a compare-and-set (PATCH only if the balance is still what we just read), so two orders
  // placed at the same moment can never spend the same points.
  const adjustPoints=async(cid,delta)=>{
    for(let i=0;i<5;i++){
      const c=await first(`customers?select=points&id=eq.${encodeURIComponent(cid)}`);
      const cur=Number(c?.points||0), next=cur+delta;
      if(next<0)return {ok:false,reason:'insufficient'};
      const rows=await sb(`customers?id=eq.${encodeURIComponent(cid)}&points=eq.${cur}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({points:next})});
      if(Array.isArray(rows)&&rows.length)return {ok:true,balance:next};
    }
    return {ok:false,reason:'busy'};
  };
  let customer=existing, isNew=false, claimed=false;
  // Existing customer who never set a password: the order itself sets it (first order after this update).
  if(existing&&!existing.pass_hash){
    const ph=await hashCode(String(b.password));
    await Promise.all([sb(`customers?id=eq.${encodeURIComponent(existing.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_hash:ph})}),
      sb(`customers?id=eq.${encodeURIComponent(existing.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pass_set_at:new Date().toISOString(),pass_fail_count:0})}).catch(()=>{})]);
    existing.pass_hash=ph; claimed=true;
  }
  if(!customer){
    isNew=true;
    const row={name,phone,phone2:b.customer?.phone2||null,saved_address:address||null};
    // Password chosen at registration (optional on the server so an order is never blocked; the menu page asks new customers for one).
    if(PASS_OK(b.password)){row.pass_hash=await hashCode(b.password);}
    const rows=await sb('customers',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});customer=rows[0];
  }
  else if(verified && name && (customer.name!==name || (b.customer?.phone2||null)!==(customer.phone2||null))){const rows=await sb(`customers?id=eq.${encodeURIComponent(customer.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({name,phone2:b.customer?.phone2||null,saved_address:address||customer.saved_address||null})});customer=rows[0]||customer;}
  let reservedBalance=null;
  if(pointsUsed>0){
    const r=await adjustPoints(customer.id,-pointsUsed);
    if(!r.ok)return fail(res,r.reason==='insufficient'?400:409,r.reason==='insufficient'?'رصيد النقط غير كافي':'حصل تغيير في رصيد النقط، جرب تاني');
    reservedBalance=r.balance;
  }
  // Review discount: CLAIM it before the order is saved (atomic: only one order can flip used=false -> true), give it back if saving fails.
  let reviewClaimed=false;
  if(reviewId){
    const got=await sb(`google_reviews?id=eq.${encodeURIComponent(reviewId)}&used=eq.false`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({used:true})}).catch(()=>null);
    if(!Array.isArray(got)||!got.length)return fail(res,409,'خصم التقييم ده اتستخدم قبل كده');
    reviewClaimed=true;
  }
  let saved=null, orderNumber='', useBD=true, useRevCol=true;
  try{
  for(let attempt=0; attempt<8 && !saved; attempt++){
    const bd=businessDay(settings);
    _T.mark('checks');   // everything before numbering: validation, prices, customer, points reservation
    // Numbering restarts at 1 for each business day (starts at settings.dayStartHour Cairo time, default 6 AM).
    let existing;
    try{
      existing=await sb(`orders?select=order_number,is_scheduled&or=(business_date.eq.${bd.date},and(business_date.is.null,created_at.gte.${encodeURIComponent(bd.startISO)}))&limit=2000`);
    }catch(e){
      if(!/business_date/.test(String(e.message)+JSON.stringify(e.data||''))) throw e;
      useBD=false;   // DB migration not applied yet -> fall back to a time-window count
      existing=await sb(`orders?select=order_number,is_scheduled&created_at=gte.${encodeURIComponent(bd.startISO)}&limit=2000`);
    }
    orderNumber=(needsPay&&!(dep&&dep.status!=='awaiting_payment'))?('Order WAIT-'+require('crypto').randomBytes(8).toString('hex')+'x'):nextOrderNumber(existing,isScheduled); _T.mark('number');
    const order={order_number:orderNumber,customer_id:customer.id,branch_id:branchId,order_type:orderType,area_id:orderType==='delivery'?areaId:null,address:orderType==='delivery'?address:null,subtotal,delivery_fee:deliveryFee,discount,total,payment_method_id:paymentId,payment_status:'pending',order_status:isOnlinePay?'awaiting_payment':'new',notes:String(b.notes||'').replace(/[\u0000-\u001f]+/g,' ').trim().slice(0,300)||null,payment_screenshot_url:receipt};
    if(isScheduled){order.is_scheduled=true;order.scheduled_for=schedWhen.toISOString();}
    if(dep){   // waits for the branch: invisible to receive / dispatch until approved (api/_deposit.js)
      order.order_status=dep.status; order.deposit_status='pending'; order.deposit_reason=dep.reason; order.deposit_amount=dep.amount;
      if(dep.receipt)order.payment_screenshot_url=dep.receipt;
      if(dep.method)order.notes=((order.notes?order.notes+'\n':'')+'💳 إيداع'+(dep.amount>0?' '+dep.amount+' ج':'')+' على '+String(dep.method.name||'تحويل')).slice(0,400);
    }
    if(needsPay){order.pay_kind=isOnlinePay?'online':'deposit'; order.kashier_amount=dueOnline;}   // paid through Kashier: confirmed by api/kashier.js
    if(useBD) order.business_date=bd.date;
    if(reviewId&&useRevCol) order.review_id=String(reviewId);
    if(useKey) order.request_key=reqKey;
    try{
      const rows=await sb('orders',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(order)}); saved=rows[0]; _T.mark('order_row');
    }catch(e){
      // Two customers ordered at the same instant and got the same number: the unique index rejected one -> retry with the next number.
      if(order.review_id&&/review_id/.test(String(e.message||'')+JSON.stringify(e.data||''))){ useRevCol=false; continue; }   // SQL لسه ما اتشغلش: احفظ الأوردر من غير الربط
      if((dep||isOnlinePay)&&/pay_kind|kashier_|PGRST204|42703/.test(String(e.message||'')+JSON.stringify(e.data||'')))throw Object.assign(new Error('شغّل ملف SQL بتاع كاشير في الداتابيز الأول (2026-11-16_kashier.sql)'),{status:500});
      if(dep&&/deposit_|PGRST204|42703/.test(String(e.message||'')+JSON.stringify(e.data||'')))throw Object.assign(new Error(DEPO.SQL_MSG),{status:500});
      const _m=String(e.message||'')+JSON.stringify(e.data||'');
      if(useKey&&/request_key/.test(_m)){
        if(e.status===409||(e.data&&e.data.code==='23505')) throw Object.assign(new Error('duplicate request'),{dupKey:true});   // another request with the same key was saved first
        useKey=false; continue;   // the SQL was not run yet: save the order without the key (old behaviour) instead of failing
      }
      const dup=e.status===409||(e.data&&e.data.code==='23505');
      if(dup&&attempt<7) continue;
      throw e;
    }
  }
  if(items.length){const baseRows=items.map(i=>({order_id:saved.id,item_id:i.id||null,name_snapshot:String(i.name||''),price_snapshot:Number(i.price||0),size_snapshot:i.size||null,flavor_snapshot:i.flavor||null,qty:Number(i.qty||1),total:Number(i.price||0)*Number(i.qty||1)}));
   // old price + % off (supabase/2026-10-13_order_item_discount.sql). If that SQL was not run yet, save the order without them.
   try{await sb('order_items',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(baseRows.map((r,k)=>({...r,old_price_snapshot:items[k].old_price||null,discount_pct:Number(items[k].discount_pct||0)||null})))})}
   catch(e){await sb('order_items',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(baseRows)})}}
  }catch(e){
    // Order (or its items) failed: remove any half-saved order and give the reserved points back.
    if(saved&&saved.id)await sb(`orders?id=eq.${encodeURIComponent(saved.id)}`,{method:'DELETE'}).catch(()=>{});
    if(reservedBalance!=null)await adjustPoints(customer.id,pointsUsed).catch(()=>{});
    if(reviewClaimed)await sb(`google_reviews?id=eq.${encodeURIComponent(reviewId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({used:false})}).catch(()=>{});
    if(e&&e.dupKey){ const dr=await dupAnswer(customer.id); if(dr)return dr; return json(res,429,{error:'طلبك لسه بيتبعت — استنى ثواني'}); }
    throw e;
  }

  // Staff push does not depend on the points bookkeeping below: start it now so the customer does not wait for the two one after the other.
  _T.mark('items');   // order_items insert (+ anything between)
  // Online / deposit orders: NO staff push now. api/kashier.js sends it when Kashier confirms the payment.
  const _notifyP=needsPay?Promise.resolve():notifyNewOrder(Object.assign({id:saved.id,orderNumber,branchId,orderType,total,awaitingPayment:false,scheduledFor:isScheduled?schedWhen.toISOString():null},
    dep?{titleOverride:dep.status==='awaiting_deposit'?'MAXS — أوردر مستني مراجعة الإيداع':'MAXS — أوردر مستني موافقة الفرع',bodyExtra:DEPO.alertText(total,dep.amount,dep.reason)}:{}));
  _notifyP.catch(()=>{});

  // Points ledger — every earn/redeem is written here (order/branch/date-stamped) so
  // it can actually be reported on, and the customer's real balance lives in the DB.
  let pointsBalance=Number(customer.points||0), pointsEarned=0;
  if(loyalty.enabled || pointsUsed>0){
    let balance=reservedBalance!=null?reservedBalance+pointsUsed:Number(customer.points||0);
    const newOrderCount=Number(customer.order_count||0)+1;
    const ledgerRows=[];
    if(pointsUsed>0){ balance-=pointsUsed; ledgerRows.push({customer_id:customer.id,order_id:saved.id,branch_id:branchId,delta:-pointsUsed,reason:'redeem',balance_after:balance}); }
    const earned=loyalty.enabled?Math.floor(total/Number(loyalty.moneyEvery||1))*Number(loyalty.pointsPerMoney||0):0;
    if(earned>0){ balance+=earned; ledgerRows.push({customer_id:customer.id,order_id:saved.id,branch_id:branchId,delta:earned,reason:'earn_spend',balance_after:balance}); }
    let bonus=0;
    if(loyalty.enabled && Number(loyalty.orderEvery||0)>0 && newOrderCount%Number(loyalty.orderEvery)===0) bonus=Number(loyalty.orderBonus||0);
    if(bonus>0){ balance+=bonus; ledgerRows.push({customer_id:customer.id,order_id:saved.id,branch_id:branchId,delta:bonus,reason:'earn_bonus',balance_after:balance}); }
    // three independent writes: run together instead of one after the other
    const _pw=await Promise.all([
      earned+bonus>0?adjustPoints(customer.id,earned+bonus):null,
      sb(`customers?id=eq.${encodeURIComponent(customer.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({order_count:newOrderCount})}),
      ledgerRows.length?sb('points_ledger',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(ledgerRows)}):null]);
    if(_pw[0]&&_pw[0].ok)balance=_pw[0].balance;
    pointsBalance=balance; pointsEarned=earned+bonus;
  }
  // The staff push is not part of the customer's order: send the answer now and let it finish after the response (Vercel waitUntil). Elsewhere: wait as before.
  _T.mark('points');
  if(!_afterResponse(_notifyP)) await _notifyP;
  _T.finish(res);
  return json(res,200,{data:{id:saved.id,order_number:orderNumber,subtotal,delivery_fee:deliveryFee,discount,total,status:needsPay?'awaiting_payment':(dep?dep.status:'new'),payment_status:'pending',awaiting_payment:needsPay,pay_url:needsPay?KSH.buildPayUrl(saved,dueOnline):null,pay_kind:needsPay?(isOnlinePay?'online':'deposit'):null,pay_due:needsPay?dueOnline:0,awaiting_deposit:false,awaiting_approval:!!(dep&&dep.status==='awaiting_approval'),deposit_amount:dep?dep.amount:0,scheduled_for:isScheduled?schedWhen.toISOString():null,points_used:pointsUsed,points_earned:pointsEarned,points_balance:(verified||isNew||claimed)?pointsBalance:null,customer_token:(verified||isNew||claimed)?issueCustomerToken(customer):null}});
 }catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}
 finally{ if(_inflightKey) _INFLIGHT.delete(_inflightKey); }
};