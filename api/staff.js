const {json,fail,sb,first,auth,issue,checkCode,upgradeCode,codeStamp,stampOk,getMenu,rateLimit,isOpen,allBranchId}=require('./_lib');const {notifyOrderStatus}=require('./_lib');const {displayNumber}=require('./_ordernum');const SCH=require('./_sched');
const appendChat=async(rawId,msg)=>{
  // Atomic append in Postgres (supabase/2026-10-07_complaint_chat.sql); falls back to the old read-then-write if that SQL was not run yet.
  try{const r=await sb('rpc/append_complaint_chat',{method:'POST',body:JSON.stringify({p_id:rawId,p_msg:[msg]})}); if(Array.isArray(r))return r[0]||null}
  catch(e){if(!(e.status===404||/append_complaint_chat|PGRST202/.test(String(e.message)+JSON.stringify(e.data||''))))throw e}
  const id=encodeURIComponent(rawId); const d=(await sb(`complaints?select=chat&id=eq.${id}&limit=1`))[0]; if(!d)return null;
  const chat=Array.isArray(d.chat)?d.chat:[]; chat.push(msg);
  const out=await sb(`complaints?id=eq.${id}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({chat,status:'in_progress'})}); return out[0]||null;
};
const sbAllRows=async(path,max=50000)=>{const out=[];for(let off=0;off<max;off+=1000){const r=await sb(`${path}&limit=1000&offset=${off}`);out.push(...r);if(r.length<1000)break}return out};
module.exports=async function(req,res){try{
 const action=new URL(req.url,'http://local').searchParams.get('action');
 if(action==='login'){if(!await rateLimit(req,res,'staff_login',10,10*60*1000))return;const b=await readBody(req),phone=String(b.phone||'').replace(/\D/g,''),code=String(b.code||'');const rows=await sb(`staff?select=*&phone=eq.${encodeURIComponent(phone)}&active=eq.true&limit=1`);const st=rows[0];if(!st||!checkCode(code,st.code_hash))return fail(res,401,'رقم التليفون أو الكود غلط');const ch=await upgradeCode('staff',st.id,code,st.code_hash);return json(res,200,{token:issue('staff',st.id,{cs:codeStamp(ch)})});}
 if(action==='branches'){return json(res,200,{data:await sb('branches?select=id,name,active,show_staff&active=eq.true&or=(show_staff.is.null,show_staff.eq.true)&order=name.asc')})}
 // موظفو الفرع (مرحلة 1): قايمة الفروع للدخول + الدخول + «أنا مين». التوكن بتاعهم نوعه 'branch' ومايدخلش على أي action تحت.
 if(action==='branch_branches'){return json(res,200,{data:await require('./_branchstaff').branchesForLogin()})}
 if(action==='branch_login'&&req.method==='POST'){return require('./_branchstaff').login(req,res,await readBody(req))}
 if(action==='branch_me'){const bu=await require('./_branchstaff').authBranch(req);if(!bu)return fail(res,401,'انتهت الجلسة');return json(res,200,{data:bu})}
 // موظف الفرع (توكن نوعه 'branch'): بيتحوّل هنا لـ "موظف" مقيّد بفرعه بس، وبياخد قايمة صغيرة من الـ actions (BRANCH_ACTIONS).
// باقي الكود تحت (فلترة الفرع، قفل اليوم، الإشعارات) مشترك مع موظفي المقر، فمفيش منطق منسوخ.
const BRANCH_ACTIONS=new Set(['orders','order_ready','operational','note_stops_list','cod_blocked_list']);   // التوزيع + الأرشيف (orders) + «جاهز» + الموقوف حاليًا (قراءة بس)
const isBranchTok=!auth(req,'staff')&&!!auth(req,'branch');
const BU=isBranchTok?await require('./_branchstaff').authBranch(req):null;
if(isBranchTok&&!BU)return fail(res,401,'انتهت الجلسة');
if(BU&&!BRANCH_ACTIONS.has(action))return fail(res,403,'الإجراء ده مش متاح لحساب الفرع');
const meTok=BU?{id:BU.id}:auth(req,'staff');if(!meTok)return fail(res,401,'انتهت الجلسة');
const st=BU?{id:BU.id,name:BU.name,phone:'',branch_id:BU.branch_id,role:'branch',all_branches:false,active:true}:(await sb(`staff?select=*&id=eq.${encodeURIComponent(meTok.id)}&active=eq.true&limit=1`))[0];if(!st||(!BU&&!stampOk(meTok,st)))return fail(res,401,'الحساب غير متاح');
await require('./_audit').hook(req,res,BU?'branch':'staff',{id:st.id,name:st.name,branch_id:st.branch_id||null},action);
const SHF=require('./_shifts');await SHF.sweepShifts().catch(()=>{});
if(action==='cod_blocked_list')return json(res,200,{data:await sb(`customers?select=name,phone,phone2,cod_block_until,cod_block_reason,cod_block_by,cod_block_kind&cod_block_until=gt.${new Date().toISOString()}&order=cod_block_at.desc&limit=500`)});
 // Nothing that CHANGES something is allowed before the employee starts a shift (or after it auto-closed). Checked here on the server, not only in the page.
 const GATED_SHIFT=new Set(['note_stop_set','stops_set','order_confirm','order_status','order_edit','order_restore','complaint_take','complaint_message','close_complaint','google_review_action','request_update','branch_message_send','order_status_msg','deposit_decide','busy_set','order_branch','delivery_switch','area_route']);
 let curShift=null;
 if(GATED_SHIFT.has(action)||(action==='payment_review'&&req.method==='POST')){
  {const de=await require('./_dayclose').dayErr();if(de)return fail(res,de[0],de[1])}
  curShift=(await sb(`shifts?select=id,break_started_at&staff_id=eq.${encodeURIComponent(st.id)}&status=eq.open&order=started_at.desc&limit=1`))[0]||null;
  if(!curShift)return fail(res,423,'ابدأ الشيفت الأول — مينفعش تعمل أي حاجة قبل بدء الشيفت');
 }
 const ALLB=await allBranchId();
 // "موظف على كل الفروع": either the new staff.all_branches flag (supabase/2026-10-14_staff_all_branches.sql) or the old trick of linking the account to a branch named exactly "كل الفروع".
 const UNIFIED_STAFF=process.env.STAFF_SINGLE_BRANCH!=='1';   /* دخول موحد: كل الموظفين على كل الفروع بفلتر الفرع. لو عايز ترجع لربط الموظف بفرع: ضيف STAFF_SINGLE_BRANCH=1 في Vercel */
 const allStaff=!BU&&(UNIFIED_STAFF||st.all_branches===true||!!(ALLB&&String(st.branch_id)===ALLB));/* موظف الفرع مقيّد بفرعه دايمًا */const scopeB=allStaff?null:st.branch_id;
 // The all-branches employee can narrow the screen to ONE branch with ?branch=<id> (sent by the page). Validated against the real branches; "" / "all" = every branch.
 let focusB=null;if(allStaff){const rb=String(new URL(req.url,'http://local').searchParams.get('branch')||'').trim();if(rb&&rb!=='all'&&rb!=='*'&&String(rb)!==String(ALLB||'')){const fb=(await sb(`branches?select=id&id=eq.${encodeURIComponent(rb)}&limit=1`).catch(()=>[]))[0];if(fb)focusB=String(fb.id)}}
 const viewB=scopeB||focusB;const busyFor=async(vb)=>{try{let q='branches?select=id,name,busy&active=eq.true';if(vb)q+=`&id=eq.${encodeURIComponent(vb)}`;const rows=((await sb(q))||[]).filter(b=>String(b.id)!==String(ALLB||'')&&String(b.name||'').replace(/\s+/g,' ').trim()!=='كل الفروع');return rows.length>0&&rows.every(b=>b.busy===true)}catch(e){return false}};      // what READ screens (orders, complaints, reports...) are filtered by
 const stopB=scopeB||focusB;      // what STOP/START screens act on: a branch employee = own branch, an all-branches employee = the branch picked at the top (never "all")
 const PICK_B='اختار الفرع من فوق الأول علشان توقف أو تشغّل فيه';
 const ORDER_STATUSES=['preparing','out_for_delivery','delivered','cancelled'];
 const orderInScope=async id=>{const o=(await sb(`orders?select=id,branch_id&id=eq.${encodeURIComponent(id||'')}&limit=1`))[0];if(!o)return {err:[404,'الأوردر غير موجود']};if(scopeB&&String(o.branch_id)!==String(scopeB))return {err:[403,'الأوردر ده مش تابع لفرعك']};return {o}};
// Receive normal orders IN ORDER (per branch): an order can't be received while an earlier normal order of the same branch is still waiting.
 // Scheduled orders are not part of the sequence; orders waiting for a payment-receipt review (or rejected) never block anyone.
 const receiveGate=async id=>{
  const e=encodeURIComponent;
  const o=(await sb(`orders?select=id,branch_id,created_at,business_date,is_scheduled,order_status&id=eq.${e(id||'')}&limit=1`).catch(()=>[]))[0];
  if(!o||o.order_status!=='new'||o.is_scheduled||!o.branch_id||!o.created_at)return null;
  const day=o.business_date?`&business_date=eq.${e(o.business_date)}`:`&created_at=gte.${e(new Date(new Date(o.created_at).getTime()-24*3600*1000).toISOString())}`;
  const earlier=((await sb(`orders?select=id,order_number,payment_status,created_at&branch_id=eq.${e(o.branch_id)}&order_status=eq.new&or=(is_scheduled.is.null,is_scheduled.eq.false)&created_at=lt.${e(o.created_at)}${day}&order=created_at.asc&limit=50`).catch(()=>[]))||[]).filter(x=>x.payment_status!=='pending_review'&&x.payment_status!=='rejected');
  return earlier.length?'لازم تستلم الأوردر '+displayNumber(earlier[0].order_number)+' الأول — استلم الأوردرات بالترتيب':null;
 };
 const complaintInScope=async id=>{const c=(await sb(`complaints?select=id,branch_id&id=eq.${encodeURIComponent(id||'')}&limit=1`))[0];if(!c)return {err:[404,'الشكوى غير موجودة']};if(scopeB&&String(c.branch_id)!==String(scopeB)&&!(ALLB&&String(c.branch_id)===String(ALLB)))return {err:[403,'الشكوى دي مش تابعة لفرعك']};return {c}};
 const branch=st.branch_id?(await sb(`branches?select=*&id=eq.${encodeURIComponent(st.branch_id)}&limit=1`))[0]:null;
 if(action==='me'){const brs=allStaff?((await sb('branches?select=id,name,active&active=eq.true&order=name.asc').catch(()=>[]))||[]).filter(b=>String(b.id)!==String(ALLB||'')&&String(b.name||'').replace(/\s+/g,' ').trim()!=='كل الفروع').map(b=>({id:b.id,name:b.name})):[];return json(res,200,{staff:{id:st.id,name:st.name,phone:st.phone,role:st.role,all_branches:allStaff,branch_id:allStaff?null:st.branch_id,branch:allStaff?{id:null,name:'كل الفروع'}:(branch?{id:branch.id,name:branch.name}:null),branches:brs}})}
 if(action==='settings'){const s=(await sb('site_settings?select=*&id=eq.1&limit=1'))[0]||{};return json(res,200,{staff_page:s.staff_page||{},texts:s.texts||{},login:{logo:s.logo||''}})}
 if(action==='stops_list'){
  if(!stopB)return fail(res,400,PICK_B);
  const ST=require('./_stops'),m=await getMenu(),br=String(stopB);
  const has=(i,k)=>ST.hasSpice(i,k);
  const [offRows,offStops,offFl]=await Promise.all([sb('offers?select=id,title,active,sizes,flavors&order=sort_order.asc,id.asc').catch(()=>[]),sb('branch_offer_stops?select=branch_id,offer_id,size_id&limit=20000').catch(()=>[]),sb('branch_offer_flavor_stops?select=branch_id,offer_id,flavor_id&limit=20000').catch(()=>[])]);
  const flMine=new Set(),flAll=new Set();(offFl||[]).forEach(x=>{const k=x.offer_id+'|'+x.flavor_id;if(String(x.branch_id)===br)flMine.add(k);if(String(x.branch_id)==='*')flAll.add(k)});
  const mineStop=new Set(),allStop=new Set();(offStops||[]).forEach(x=>{const k=x.offer_id+'|'+(x.size_id||'');if(String(x.branch_id)===br)mineStop.add(k);if(String(x.branch_id)==='*')allStop.add(k)});
  const offers=offRows.map(o=>({id:o.id,title:o.title||'عرض',off_all:o.active===false||allStop.has(o.id+'|'),off:o.active===false||mineStop.has(o.id+'|')||allStop.has(o.id+'|'),
    sizes:(Array.isArray(o.sizes)?o.sizes:[]).filter(z=>z&&z.active!==false).map(z=>({id:z.id,name:z.name,off:mineStop.has(o.id+'|'+z.id)||allStop.has(o.id+'|'+z.id),off_all:allStop.has(o.id+'|'+z.id)})),
    flavors:(Array.isArray(o.flavors)?o.flavors:[]).filter(f=>f&&f.active!==false).map(f=>({id:f.id,name:f.name,kind:ST.spiceKind(f.name),off:flMine.has(o.id+'|'+f.id)||flAll.has(o.id+'|'+f.id),off_all:flAll.has(o.id+'|'+f.id)}))}));
  const areas=await sb(`delivery_areas?select=id,name,active&branch_id=eq.${encodeURIComponent(br)}&order=name.asc&limit=1000`).catch(()=>[]);
  return json(res,200,{branch_id:br,offers,areas:(areas||[]).map(a=>({id:a.id,name:a.name,active:a.active!==false})),
    categories:m.categories.map(c=>({id:c.id,name:c.name,icon:c.icon||'',active:c.active!==false})),
    items:m.items.map(i=>({id:i.id,category_id:i.category_id,name:i.name,
      off_all:i.active===false,
      off:i.active===false||(i.stoppedIn||[]).map(String).includes(br),
      flavors:(i.flavors||[]).filter(f=>f.active!==false&&!ST.spiceKind(f.name)).map(f=>({id:f.id,name:f.name,off:(f.stoppedIn||[]).map(String).some(x=>x===br||x==='*'),off_all:(f.stoppedIn||[]).map(String).includes('*')})),
      sizes:(i.sizes||[]).map(z=>({id:z.id,name:z.name,off:(z.stoppedIn||[]).map(String).some(x=>x===br||x==='*'),off_all:(z.stoppedIn||[]).map(String).includes('*')})),
      has_normal:has(i,'normal'),has_hot:has(i,'hot'),
      normal_off:((i.spiceStops&&i.spiceStops.normal)||[]).map(String).some(x=>x===br||x==='*'),
      hot_off:((i.spiceStops&&i.spiceStops.hot)||[]).map(String).some(x=>x===br||x==='*')}))});
 }
 if(action==='stops_set'){
  if(!stopB)return fail(res,400,PICK_B);
  const b=await readBody(req),ST=require('./_stops');
  // Delivery areas: only areas of the staff member's own branch can be stopped / started.
  if(b.area_id){
   const ar=(await sb(`delivery_areas?select=id,branch_id&id=eq.${encodeURIComponent(b.area_id)}&limit=1`))[0];
   if(!ar)return fail(res,404,'المنطقة غير موجودة');
   if(String(ar.branch_id)!==String(stopB))return fail(res,403,'المنطقة دي مش تابعة لفرعك');
   await sb(`delivery_areas?id=eq.${encodeURIComponent(ar.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:b.active!==false})});
   return json(res,200,{ok:true,affected:1});
  }
  // branchId is ALWAYS the staff member's own branch - never taken from the request.
  if(b.flavor_id){try{const out=await ST.setFlavorStop({flavor_id:b.flavor_id,active:b.active!==false,branchId:stopB});return json(res,200,{ok:true,affected:out.affected})}catch(e){if(e instanceof ST.StopError)return fail(res,e.status,e.message);throw e}}
  if(b.size_id){try{const out=await ST.setSizeStop({size_id:b.size_id,active:b.active!==false,branchId:stopB});return json(res,200,{ok:true,affected:out.affected})}catch(e){if(e instanceof ST.StopError)return fail(res,e.status,e.message);throw e}}
  if(b.offer_flavor_id){try{const out=await ST.setOfferFlavorStop({offer_id:b.offer_id,flavor_id:b.offer_flavor_id,active:b.active!==false,branchId:stopB});return json(res,200,{ok:true,affected:out.affected})}catch(e){if(e instanceof ST.StopError)return fail(res,e.status,e.message);throw e}}
  if(b.offers_spice){try{const out=await ST.bulkOfferSpice({what:b.offers_spice,active:b.active!==false,branchId:stopB});return json(res,200,{ok:true,affected:out.affected})}catch(e){if(e instanceof ST.StopError)return fail(res,e.status,e.message);throw e}}
  if(b.offer_id){try{const out=await ST.setOfferStop({offer_id:b.offer_id,size_id:b.offer_size_id||'',active:b.active!==false,branchId:stopB});return json(res,200,{ok:true,affected:out.affected})}catch(e){if(e instanceof ST.StopError)return fail(res,e.status,e.message);throw e}}
  const what=['item','hot','normal'].includes(b.what)?b.what:'item';
  const target=b.category_id?{scope:'category',category_id:String(b.category_id)}:{scope:'items',item_ids:[String(b.item_id||'')]};
  // branchId is ALWAYS the staff member's own branch - it is never taken from the request.
  try{const out=await ST.bulkStop({...target,what,active:b.active!==false,branchId:stopB});return json(res,200,{ok:true,affected:out.affected})}
  catch(e){if(e instanceof ST.StopError)return fail(res,e.status,e.message);throw e}
 }
 if(action==='live_offers'){   // read-only: what is on offer now in the staff member's branch
  if(!stopB)return fail(res,400,PICK_B);
  const [m,offRows,offStops]=await Promise.all([getMenu(),sb('offers?select=id,title,description,price,active,sizes&order=sort_order.asc,id.asc').catch(()=>[]),sb('branch_offer_stops?select=branch_id,offer_id,size_id&limit=20000').catch(()=>[])]);
  return json(res,200,{data:require('./_discounts').liveDiscounts({menu:m,offers:offRows,offerStops:offStops},stopB)});
 }
 if(action==='note_stops_list'){   // order-notes stops for the staff member's branch (+ the all-branches ones, read-only)
  if(!stopB)return fail(res,400,PICK_B);
  let rows=[];try{rows=await sb('order_note_stops?select=kind,target_id,branch_id&limit=5000')}catch(e){return fail(res,500,'جدول إيقاف الملاحظات مش موجود — الإدارة لازم تشغّل ملف SQL الجديد')}
  rows=rows.filter(r=>r.branch_id==='*'||String(r.branch_id)===String(stopB));
  const [m,of]=await Promise.all([getMenu(),sb('offers?select=id,title&order=sort_order.asc,id.asc').catch(()=>[])]);
  return json(res,200,{data:{stops:rows.map(r=>({kind:r.kind,target_id:r.target_id,all:r.branch_id==='*'})),categories:m.categories.map(c=>({id:c.id,name:c.name})),items:m.items.map(i=>({id:i.id,name:i.name,category_id:i.category_id})),offers:(of||[]).map(o=>({id:o.id,title:o.title}))}});
 }
 if(action==='note_stop_set'&&req.method==='POST'){   // own branch only (never '*')
  if(!stopB)return fail(res,400,PICK_B);
  const b=await readBody(req),kind=String(b.kind||''),target=kind==='branch'?'':String(b.target_id||'');
  if(!['branch','category','item','offer'].includes(kind)||(kind!=='branch'&&!target))return fail(res,400,'بيانات الإيقاف غير صحيحة');
  try{
   if(b.stopped!==false)await sb('order_note_stops?on_conflict=kind,target_id,branch_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({kind,target_id:target,branch_id:String(stopB)})});
   else await sb(`order_note_stops?kind=eq.${encodeURIComponent(kind)}&target_id=eq.${encodeURIComponent(target)}&branch_id=eq.${encodeURIComponent(String(stopB))}`,{method:'DELETE'});
  }catch(e){return fail(res,500,'تعذر الحفظ — الإدارة لازم تشغّل ملف SQL الجديد')}
  return json(res,200,{ok:true});
 }
 if(action==='operational'){const [br,ar,m,of]=await Promise.all([sb('branches?select=id,name,active,show_staff&show_staff=eq.true'),sb(`delivery_areas?select=id,name,active${viewB?`&branch_id=eq.${encodeURIComponent(viewB)}`:''}`),getMenu(),sb('offers?select=id,title,active').catch(()=>[])]);const nm={}; br.forEach(b=>{nm[String(b.id)]=b.name});
 const stoppedItems=[]; m.items.forEach(i=>{ const ins=(i.stoppedIn||[]).map(String); const mine=viewB?ins.includes(String(viewB)):ins.length>0;
   if(i.active===false) stoppedItems.push({id:i.id,name:i.name,active:false,where:'كل الفروع'});
   else if(mine) stoppedItems.push({id:i.id,name:i.name,active:false,where:viewB?'':ins.map(x=>nm[x]||'').filter(Boolean).join('، ')}); });
 const ST=require('./_stops');const SO=await ST.listSizeOfferStops().catch(()=>({sizes:[],offers:[],flavors:[],offer_flavors:[]}));const mine=r=>!viewB||String(r.branch_id)===String(viewB)||r.branch_id==='*';const tag=r=>({...r,mine:!!viewB});
 return json(res,200,{cms:{size_stops:SO.sizes.filter(mine).map(tag),offer_stops:SO.offers.filter(mine).map(tag),offer_flavor_stops:(SO.offer_flavors||[]).filter(mine).map(tag),flavor_stops:(SO.flavors||[]).filter(mine).map(tag),spice_stops:((await ST.listSpiceStops().catch(()=>[]))||[]).filter(mine).map(tag),branches:br.filter(b=>!viewB||String(b.id)===String(viewB)),delivery_areas:ar,offers:of,categories:m.categories,menu:m.categories.map(c=>({...c,items:m.items.filter(i=>i.category_id===c.id)})),items:stoppedItems}})}
 // Customer extra / edit requests (written by the customer from the tracking page): the staff sees them here and answers with one tap.
 // يوم العمل: إنهاء اليوم / بداية يوم عمل — لموظف «كل الفروع» بس (نفس قواعد الكول سنتر العام). منفصل عن إنهاء الشيفت.
 if(action==='day_status'){
  const st2=await require('./_dayclose').status();
  return json(res,200,{data:{...st2,can_manage:allStaff}});
 }
 if(action==='panel_summary'){   // floating summary panel: what came in since the work day started (open orders / new complaints / stops are read from data the page already holds)
  const c=await require('./_dayclose').current();
  if(!c.ready||!c.open||!c.day)return json(res,200,{data:{ready:!!c.ready,open:false}});
  const since=encodeURIComponent(c.day.started_at);
  const ob=viewB?`&branch_id=eq.${encodeURIComponent(viewB)}`:'';
  const cb=viewB?(ALLB?`&branch_id=in.(${encodeURIComponent(viewB)},${encodeURIComponent(ALLB)})`:`&branch_id=eq.${encodeURIComponent(viewB)}`):'';
  const [os,cs]=await Promise.all([
   sb(`orders?select=id&created_at=gte.${since}&order_status=not.in.(cancelled,rejected,awaiting_deposit,awaiting_approval,awaiting_payment)${ob}&limit=10000`).catch(()=>null),
   sb(`complaints?select=id&created_at=gte.${since}${cb}&limit=10000`).catch(()=>null)]);
  return json(res,200,{data:{ready:true,open:true,since:c.day.started_at,orders_today:Array.isArray(os)?os.length:null,complaints_today:Array.isArray(cs)?cs.length:null}});
 }
 if((action==='day_end'||action==='day_start')&&req.method==='POST'){
  if(!allStaff)return fail(res,403,'إنهاء اليوم وبداية اليوم لموظف «كل الفروع» بس');
  const D=require('./_dayclose'), who=String(st.name||st.id||'staff');
  const r=action==='day_end'?await D.endDay(who):await D.startDay(who);
  if(r.err)return fail(res,r.err[0],r.err[1]);
  return json(res,200,{ok:true,summary:r.summary||null});
 }
 if(action==='requests'){
  const e=encodeURIComponent, bf=allStaff?(focusB?`&branch_id=eq.${e(focusB)}`:''):`&branch_id=eq.${e(st.branch_id||'')}`;
  const since=await require('./_orderrequest').sinceIso();
  const rows=await require('./_orderrequest').listRows(`created_at=gte.${e(since)}${bf}`,100);
  const list=Array.isArray(rows)?rows:[];
  return json(res,200,{data:list,new_count:list.filter(r=>r.status==='new').length});
 }
 if(action==='request_update'&&req.method==='POST'){
  const b=await readBody(req); const status=String(b.status||'');
  if(!['accepted','declined','done'].includes(status))return fail(res,400,'حالة غير مسموحة');
  const r0=await require('./_orderrequest').loadRow(b.id);
  if(!r0)return fail(res,404,'الطلب غير موجود');
  if(scopeB&&String(r0.branch_id)!==String(scopeB))return fail(res,403,'الطلب ده مش تابع لفرعك');
  const u=await require('./_orderrequest').updateRequest(r0,status,{kind:'staff',name:String(st.name||st.id||'staff')});
  if(u.err)return fail(res,u.err[0],u.err[1]);
  return json(res,200,u);
 }
 // Branch messages to the customer (بند 5): free text on any order of the employee's branch, any order status. History + send.
 if(action==='branch_messages'){
  const g=await orderInScope(new URL(req.url,'http://local').searchParams.get('order_id'));if(g.err)return fail(res,g.err[0],g.err[1]);
  return json(res,200,{data:await require('./_branchmsg').listOrder(g.o.id)});
 }
 if(action==='order_status_msg'&&req.method==='POST'){
  if(!await rateLimit(req,res,'order_status_msg',60,60*1000))return;
  const b=await readBody(req);const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1]);
  const os0=(await sb('site_settings?select=landing&id=eq.1&limit=1').catch(()=>[]))[0]?.landing?.order_settings||{};
  const o1=(await sb(`orders?select=id,order_type,order_status&id=eq.${encodeURIComponent(g.o.id)}&limit=1`))[0];if(!o1)return fail(res,404,'الأوردر غير موجود');
   if(o1.order_status!=='out_for_delivery')return fail(res,409,o1.order_type==='pickup'?'رسالة العميل بتتبعت بس لما الأوردر يبقى «جاهز الآن»':'رسالة العميل بتتبعت بس لما الأوردر يبقى «خرج للتوصيل»');
  const r=await SCH.sendStatusMsg(o1,SCH.getSettings(os0),'staff',st.name,true);
  if(r&&r.err)return fail(res,r.err[0],r.err[1]);
  if(r&&r.skipped)await SCH.markDelivered(o1.id);
  return json(res,200,{ok:true,already:!!(r&&r.skipped)});
 }
 if(action==='branch_message_send'&&req.method==='POST'){
  if(!await rateLimit(req,res,'branch_msg',30,60*1000))return;
  const b=await readBody(req);const g=await orderInScope(b.order_id);if(g.err)return fail(res,g.err[0],g.err[1]);
  const r=await require('./_branchmsg').send({orderId:g.o.id,text:b.text,kind:'staff',name:st.name});
  if(r.err)return fail(res,r.err[0],r.err[1]);
  return json(res,200,{ok:true,data:r.row});
 }
 if(action==='pickup_state'){if(!viewB)return json(res,200,{ok:true,branch:null});const r=((await sb(`branches?select=id,name,pickup_paused&id=eq.${encodeURIComponent(viewB)}`))||[])[0];return json(res,200,{ok:true,branch:r?{id:String(r.id),name:r.name,paused:r.pickup_paused===true}:null})}if(action==='pickup_pause'&&req.method==='POST'){const b=await readBody(req);if(!viewB)return fail(res,400,'اختار فرع من الفلتر الأول');try{await sb(`branches?id=eq.${encodeURIComponent(viewB)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pickup_paused:b.paused===true})})}catch(e){return fail(res,500,'مش قادر أحفظ إيقاف الحجز')}return json(res,200,{ok:true,paused:b.paused===true})}if(action==='busy_set'){const b=await readBody(req);const want=b.busy===true;try{let q='branches?active=eq.true';if(viewB)q+=`&id=eq.${encodeURIComponent(viewB)}`;else if(ALLB)q+=`&id=neq.${encodeURIComponent(ALLB)}`;await sb(q,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({busy:want,busy_at:want?new Date().toISOString():null})})}catch(e){return fail(res,500,'مش قادر أحفظ حالة «مشغول» — شغّل ملف SQL: supabase/2026-10-23_branch_busy.sql')}try{const nowI=new Date().toISOString();
   // العداد بيقف زي الاستراحة. استثناء: موظف «كل الفروع» لما يقفل فرع واحد بس — وردّيته (branch_id=null) لو اتحطت على استراحة هتخلّي كل الفروع تبان من غير موظف.
   if(want){ if(!(allStaff&&focusB)&&curShift&&!curShift.break_started_at)await sb(`shifts?id=eq.${encodeURIComponent(curShift.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({break_started_at:nowI})}); }
   else{ let q='shifts?select=id,break_seconds,break_started_at,breaks&status=eq.open&break_started_at=not.is.null';if(viewB)q+=`&or=(branch_id.eq.${encodeURIComponent(viewB)},branch_id.is.null)`;
     const rs=(await sb(q).catch(()=>[]))||[];
     for(const r of rs){const dur=Math.max(0,Date.now()-new Date(r.break_started_at).getTime())/1000,bs=Number(r.break_seconds||0)+dur;
       // «متاح الآن» بيقفل الاستراحة وبيسجّلها في قايمة الاستراحات (عشان عددها وتفاصيلها يظهروا في أرشيف الشفتات زي مدتها)
       const brks=(Array.isArray(r.breaks)?r.breaks.slice():[]);brks.push({started_at:r.break_started_at,ended_at:nowI,duration_seconds:Math.floor(dur)});
       await sb(`shifts?id=eq.${encodeURIComponent(r.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({break_started_at:null,break_seconds:Math.floor(bs),breaks:brks})}).catch(()=>{});} }
  }catch(e){console.error('busy shift timer',e.message)}
  return json(res,200,{ok:true,busy:want})}
 if(action==='orders'){await SCH.sweep((await sb('site_settings?select=landing&id=eq.1&limit=1').catch(()=>[]))[0]?.landing?.order_settings||{},allStaff?(focusB||null):(st.branch_id||null));let q=`orders?select=id,order_number,order_type,area_id,address,subtotal,delivery_fee,discount,review_id,total,order_status,payment_status,payment_method_id,pay_kind,pay_method,pay_card_brand,pay_last4,paid_amount,deposit_amount,notes,created_at,is_scheduled,scheduled_for,preparing_started_at,out_for_delivery_at,delivered_at,cancelled_by,cancelled_at,cancel_ack_at,branch_id,handled_by,customers(name,phone,phone2),branches(name),deposit_reason,deposit_status,status_msg_at,paid_at,deposit_decided_at&order=created_at.desc&limit=200&order_status=neq.awaiting_payment${allStaff?(focusB?`&branch_id=eq.${encodeURIComponent(focusB)}`:''):`&branch_id=eq.${encodeURIComponent(st.branch_id||'')}`}`;
  {const sp0=new URL(req.url,'http://local').searchParams,f0=String(sp0.get('from')||''),t0=String(sp0.get('to')||''),ymd0=/^\d{4}-\d{2}-\d{2}$/;
   if(ymd0.test(f0)){
    const cMid0=d=>{const g=new Date(d+'T00:00:00Z');const h=Number(g.toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24;return new Date(g.getTime()-h*3600e3+(Number(process.env.DAY_START_HOUR)||5)*3600e3)};
    let to0=ymd0.test(t0)&&t0>=f0?t0:f0; if((new Date(to0)-new Date(f0))>92*864e5)to0=new Date(new Date(f0).getTime()+92*864e5).toISOString().slice(0,10);
    q=q.replace('&order=created_at.desc&limit=200',`&order_status=in.(delivered,done,cancelled)&created_at=gte.${encodeURIComponent(cMid0(f0).toISOString())}&created_at=lt.${encodeURIComponent(new Date(cMid0(to0).getTime()+864e5).toISOString())}&order=created_at.desc&limit=1000`);
   }}
  const all_=(await sb(q)).filter(o=>!(o.order_status==='cancelled'&&/^Order WAIT-/.test(String(o.order_number||''))&&o.payment_status!=='paid_late'));const os=all_.filter(o=>!(o.is_scheduled&&o.order_status==='new')).concat(all_.filter(o=>o.is_scheduled&&o.order_status==='new'&&o.payment_status!=='pending_review'&&o.payment_status!=='rejected'));{const need=os.filter(o=>['new','preparing','out_for_delivery','awaiting_deposit','awaiting_approval','awaiting_payment'].includes(o.order_status)||o.payment_status==='pending_review').map(o=>encodeURIComponent(o.id));const rm={};if(need.length){const rc=await sb(`orders?select=id,payment_screenshot_url&id=in.(${need.join(',')})&payment_screenshot_url=not.is.null`).catch(()=>[]);rc.forEach(r=>{rm[String(r.id)]=r.payment_screenshot_url})}os.forEach(o=>{o.payment_screenshot_url=rm[String(o.id)]||null;if(['confirmed','deposit_paid'].includes(String(o.payment_status))){o.paid_online=true;o.pay_label=require('./kashier').payLabel(o.pay_method,o.pay_card_brand,o.pay_last4);o.cash_due=Math.max(0,Number(o.total||0)-Number(o.paid_amount||0))}})}
{const wid=os.filter(o=>['awaiting_deposit','awaiting_approval','awaiting_payment'].includes(o.order_status)).map(o=>encodeURIComponent(o.id));if(wid.length){const rows=os.filter(o=>['awaiting_deposit','awaiting_approval','awaiting_payment'].includes(o.order_status));const dm={};(Array.isArray(rows)?rows:[]).forEach(r=>{dm[String(r.id)]=r});os.forEach(o=>{const r=dm[String(o.id)];o.deposit=r?{amount:Number(r.deposit_amount||0),reason:r.deposit_reason||null,status:r.deposit_status||'pending'}:null})}}
{const lk={};const fin=os.filter(o=>['delivered','done','cancelled'].includes(o.order_status));if(fin.length){const minC=fin.reduce((m,o)=>(!m||o.created_at<m)?o.created_at:m,'');const rr=await sb(`orders?select=id&locked_at=not.is.null&created_at=gte.${encodeURIComponent(minC)}&limit=5000`).catch(()=>[]);(Array.isArray(rr)?rr:[]).forEach(r=>{lk[String(r.id)]=1})}os.forEach(o=>{o.locked=!!lk[String(o.id)]})}
{const ids=os.map(o=>encodeURIComponent(o.id));const by={};if(ids.length){const rows=[];for(let k=0;k<ids.length;k+=80){try{rows.push(...await sb(`order_items?select=*&order_id=in.(${ids.slice(k,k+80).join(',')})&order=id.asc&limit=5000`))}catch(e){console.error('staff order_items chunk',e.message)}}for(const r of rows)(by[String(r.order_id)]=by[String(r.order_id)]||[]).push(r)}for(const o of os)o.items=by[String(o.id)]||[];if(ids.length){try{const sm=os;const mm={};const _osById=new Map(os.map(o=>[String(o.id),o]));(sm||[]).forEach(x=>{mm[String(x.id)]=x.status_msg_at;const _o=_osById.get(String(x.id));if(_o){const _t=[_o.created_at,x.paid_at,x.deposit_decided_at].filter(Boolean).map(v=>new Date(v).getTime()).filter(Number.isFinite);_o.shown_at=_t.length?new Date(Math.max(..._t)).toISOString():_o.created_at}});for(const o of os)o.status_msg_at=mm[String(o.id)]||null}catch(e){}}}const settings=(await sb('site_settings?select=landing&id=eq.1&limit=1'))[0]?.landing?.order_settings||{mode:'manual',manualOpen:true}; const siteOpen=isOpen(settings); const shBr=allStaff?focusB:st.branch_id;const branchShiftOpen=shBr?!!((await SHF.openShiftsFor(shBr,{noBreak:true}))[0]):true; const accepting=siteOpen&&branchShiftOpen;const busyNow=await busyFor(viewB); const pmRows=await sb('payment_methods?select=id,name,type').catch(()=>[]);const pmById={};pmRows.forEach(p=>{pmById[String(p.id)]=p});const arIds=[...new Set(os.map(o=>o.area_id).filter(Boolean).map(String))];const arName={};if(arIds.length){(await sb(`delivery_areas?select=id,name&id=in.(${arIds.map(encodeURIComponent).join(',')})`).catch(()=>[])).forEach(a=>{arName[String(a.id)]=a.name})}const cashierN=await require('./_receipt').staffNames(sb,os);return json(res,200,{data:os.map(o=>({cashier_name:cashierN[String(o.handled_by)]||'',area_name:arName[String(o.area_id)]||'',payment_method:(pmById[String(o.payment_method_id)]||{}).name||'',payment_type:(pmById[String(o.payment_method_id)]||{}).type||'',id:o.id,order_code:o.order_number,deposit:o.deposit||null,customer:o.customers?{name:o.customers.name,phone:o.customers.phone,phone2:o.customers.phone2||''}:null,branch:o.branches?{name:o.branches.name}:null,branch_id:o.branch_id||null,order_type:o.order_type,area_id:o.area_id,address:o.address,subtotal:Number(o.subtotal||0),delivery_fee:Number(o.delivery_fee||0),discount:Number(o.discount||0),discount_kind:(o.review_id?'تقييم':('review_id' in o?'نقاط':'')),total:Number(o.total||0),status:o.order_status,payment_status:o.payment_status,payment_screenshot_url:o.payment_screenshot_url||null,paid_online:!!o.paid_online,pay_label:o.pay_label||'',cash_due:o.cash_due==null?null:o.cash_due,paid_amount:Number(o.paid_amount||0),payment_method_id:o.payment_method_id,notes:o.notes||'',created_at:o.created_at,shown_at:o.shown_at||o.created_at,is_scheduled:!!o.is_scheduled,scheduled_for:o.scheduled_for||null,preparing_started_at:o.preparing_started_at||null,out_for_delivery_at:o.out_for_delivery_at||null,delivered_at:o.delivered_at||null,cancelled_by:o.cancelled_by||null,cancelled_at:o.cancelled_at||null,cancel_ack_at:o.cancel_ack_at||null,locked:!!o.locked,status_msg_at:o.status_msg_at||null,items:o.items.map(i=>({line_id:i.id,id:i.item_id,name:i.name_snapshot,qty:i.qty,price:Number(i.price_snapshot||0),old_price:Number(i.old_price_snapshot||0)||null,discount_pct:Number(i.discount_pct||0),size:i.size_snapshot,flavor:i.flavor_snapshot,total:Number(i.total||0)}))})),accepting_orders:accepting,busy:busyNow,status_cfg:(()=>{const SS=SCH.getSettings(settings);return {delivery_min:SS.status_prep_delivery_min,pickup_min:SS.status_prep_pickup_min,auto_msg_min:SS.status_auto_msg_min}})()})}
 if(action==='cancel_ack'&&req.method==='POST'){const b=await readBody(req);const ids=(Array.isArray(b.ids)?b.ids:[b.id]).map(x=>String(x||'')).filter(Boolean).slice(0,200);if(!ids.length)return fail(res,400,'مفيش أوردر');const brf=allStaff?'':`&branch_id=eq.${encodeURIComponent(st.branch_id||'')}`;await sb(`orders?id=in.(${ids.map(encodeURIComponent).join(',')})&order_status=eq.cancelled&cancel_ack_at=is.null${brf}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({cancel_ack_at:new Date().toISOString(),cancel_ack_by:String(st.name||'').slice(0,60)})});return json(res,200,{ok:true})}
 if(action==='new_alerts'){   /* تنبيه: أوردرات new في فروع غير المختار فوق الشاشة */
  if(!allStaff||!focusB)return json(res,200,{data:{total:0,branches:[]}});
  const since=new Date(Date.now()-2*864e5).toISOString();
  const rows=await sb(`orders?select=id,branch_id,created_at&order_status=eq.new&or=(is_scheduled.eq.false,is_scheduled.is.null)&branch_id=neq.${encodeURIComponent(focusB)}&created_at=gte.${encodeURIComponent(since)}&order=created_at.asc&limit=300`).catch(()=>[]);
  const bn={};((await sb('branches?select=id,name').catch(()=>[]))||[]).forEach(b=>{bn[String(b.id)]=b.name});
  const by={};
  (Array.isArray(rows)?rows:[]).forEach(o=>{const k=String(o.branch_id||'');if(!k||k===String(ALLB||''))return;const g=by[k]||(by[k]={id:k,name:bn[k]||'',count:0,oldest:o.created_at});g.count++});
  const list=Object.values(by);
  return json(res,200,{data:{total:list.reduce((a,x)=>a+x.count,0),branches:list}});
}
 if(action==='complaints'){const cb=viewB;const _dh=Number(process.env.DAY_START_HOUR)||5,_dk=new Date(Date.now()-_dh*3600e3).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'}),_g=new Date(_dk+'T00:00:00Z'),_gh=Number(_g.toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24,cmpDs=_g.getTime()-_gh*3600e3+_dh*3600e3;const d=await sb(`complaints?select=*&order=created_at.desc&limit=100${cb?(ALLB?`&branch_id=in.(${encodeURIComponent(cb)},${encodeURIComponent(ALLB)})`:`&branch_id=eq.${encodeURIComponent(cb)}`):''}`);const bnm={};if(allStaff){((await sb('branches?select=id,name').catch(()=>[]))||[]).forEach(b=>{bnm[String(b.id)]=b.name})}const cmpN=await require('./_lib').cmpCounts(d);return json(res,200,{data:d.filter(x=>x.assigned_to===st.id||(Array.isArray(x.routed_staff)&&x.routed_staff.includes(st.id))||(!x.routed_callcenter&&!(x.routed_staff&&x.routed_staff.length))||(x.status!=='closed'&&new Date(x.created_at).getTime()>=cmpDs)).map(x=>({...(allStaff?{...x,branch_name:bnm[String(x.branch_id)]||''}:x),cmp_count:cmpN[String(x.phone||'').replace(/\D/g,'')]||1}))})}
 if(action==='reports'){
  const ymd=/^\d{4}-\d{2}-\d{2}$/,sp=new URL(req.url,'http://local').searchParams,DH=Number(process.env.DAY_START_HOUR)||5,cDay=d=>new Date(new Date(d).getTime()-DH*3600e3).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
  const cMid=d=>{const g=new Date(d+'T00:00:00Z');const h=Number(g.toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24;return new Date(g.getTime()-h*3600e3+DH*3600e3)};
  let from=String(sp.get('from')||''),to=String(sp.get('to')||'');if(!ymd.test(from))from=cDay(new Date());if(!ymd.test(to)||to<from)to=from;if((new Date(to)-new Date(from))>92*864e5)from=cDay(new Date(new Date(to).getTime()-92*864e5));
  const A=encodeURIComponent(cMid(from).toISOString()),B=encodeURIComponent(new Date(cMid(to).getTime()+864e5).toISOString()),bq=viewB?`&branch_id=eq.${encodeURIComponent(viewB)}`:'';
  const [os,pms,cs]=await Promise.all([sbAllRows(`orders?select=id,order_number,total,order_status,order_type,is_scheduled,scheduled_for,payment_method_id,payment_status,created_at,branch_id,customers(name)&created_at=gte.${A}&created_at=lt.${B}${bq}&or=(order_number.not.like.Order%20WAIT-*,payment_status.eq.paid_late)&order=created_at.desc,id.desc`),sb('payment_methods?select=id,name,type').catch(()=>[]),sbAllRows(`complaints?select=id,status,branch_id&created_at=gte.${A}&created_at=lt.${B}${bq}&order=id.asc`).catch(()=>[])]);
  const bnm={};if(allStaff){((await sb('branches?select=id,name').catch(()=>[]))||[]).forEach(b=>{bnm[String(b.id)]=b.name})}const pm={};pms.forEach(p=>{pm[String(p.id)]=p});const bad=o=>['cancelled','rejected','awaiting_deposit','awaiting_approval','awaiting_payment'].includes(o.order_status),good=os.filter(o=>!bad(o));
  const online=o=>(pm[String(o.payment_method_id)]||{}).type==='online'||['pending_review','confirmed','rejected'].includes(o.payment_status),sum=a=>a.reduce((x,o)=>x+Number(o.total||0),0);
  let items=[];if(good.length){for(let i=0;i<good.length;i+=100){const part=good.slice(i,i+100).map(o=>encodeURIComponent(o.id)).join(',');items.push(...await sb(`order_items?select=name_snapshot,qty,order_id&order_id=in.(${part})&limit=5000`).catch(()=>[]))}}
  const sold={};items.forEach(i=>{const n=String(i.name_snapshot||'').trim();if(n)sold[n]=(sold[n]||0)+Number(i.qty||1)});
  const on=good.filter(online);
  // New numbers (optional columns: without the deposit / cancelled_by SQL they simply come back as zeros). Same branch scope as the rest of the report.
  const exO=await sbAllRows(`orders?select=id,handled_by,order_status,total,created_at,preparing_started_at,deposit_status,deposit_amount,cancelled_by&created_at=gte.${A}&created_at=lt.${B}${bq}&order=id.asc`).catch(()=>[]);
  const exR=await sbAllRows(`order_requests?select=status&created_at=gte.${A}&created_at=lt.${B}${bq}&order=id.asc`).catch(()=>[]);
  const more={deposit_pending:exO.filter(x=>x.deposit_status==='pending').length,deposit_approved:exO.filter(x=>x.deposit_status==='approved').length,deposit_rejected:exO.filter(x=>x.deposit_status==='rejected').length,deposit_amount:exO.filter(x=>x.deposit_status==='approved').reduce((t,x)=>t+Number(x.deposit_amount||0),0),cancelled_by_customer:exO.filter(x=>x.order_status==='cancelled'&&x.cancelled_by==='customer').length,cancelled_by_staff:exO.filter(x=>x.order_status==='cancelled'&&['staff','callcenter'].includes(x.cancelled_by)).length,cancelled_by_review:exO.filter(x=>x.order_status==='cancelled'&&['receipt_rejected','deposit_rejected'].includes(x.cancelled_by)).length,requests:exR.length,requests_new:exR.filter(x=>x.status==='new').length};
  // The logged-in employee's OWN numbers for the period (not his colleagues').
  const mineAll=exO.filter(o=>String(o.handled_by)===String(st.id)),mineOk=mineAll.filter(o=>!bad(o)),acc=mineOk.filter(o=>o.preparing_started_at).map(o=>(new Date(o.preparing_started_at)-new Date(o.created_at))/60000).filter(m=>Number.isFinite(m)&&m>=0&&m<1440);
  const mine={orders:mineOk.length,delivered:mineOk.filter(o=>['delivered','done'].includes(o.order_status)).length,revenue:sum(mineOk),cancelled:mineAll.length-mineOk.length,avg_accept_min:acc.length?Math.round(acc.reduce((a,x)=>a+x,0)/acc.length):0};
  let bcols;if(allStaff&&!focusB){try{const actR=await sb('branches?select=id&active=eq.true').catch(()=>null),act=Array.isArray(actR)?new Set(actR.map(x=>String(x.id))):null;const plr=await sb(`points_ledger?select=delta,reason,branch_id&created_at=gte.${A}&created_at=lt.${B}&limit=20000`).catch(()=>[]),dmr=await sbAllRows(`orders?select=id,discount&created_at=gte.${A}&created_at=lt.${B}&discount=gt.0&order=id.asc`).catch(()=>[]),dm={};dmr.forEach(x=>{dm[String(x.id)]=Number(x.discount||0)});const isR=r=>r.reason==='cancel_refund'||(r.delta<0&&r.reason!=='cancel_revoke'),bs=(a,k)=>k==null?a:a.filter(x=>String(x.branch_id)===k),calc=k=>{const g=bs(good,k),a=bs(os,k),on2=g.filter(online),p=bs(Array.isArray(plr)?plr:[],k),d=g.filter(o=>dm[String(o.id)]>0);return{tn:g.length,ts:g.filter(o=>o.is_scheduled).length,tamt:sum(g),delivery:g.filter(o=>o.order_type!=='pickup'&&!o.is_scheduled).length,pickup:g.filter(o=>o.order_type==='pickup'&&!o.is_scheduled).length,pts:Math.abs(p.filter(isR).reduce((t,r)=>t+Number(r.delta||0),0)),disc_n:d.length,disc_amt:d.reduce((t,o)=>t+dm[String(o.id)],0),online_n:on2.length,online_amt:sum(on2),complaints:bs(cs,k).length,cancelled:a.length-g.length}};bcols={total:calc(null),branches:Object.keys(bnm).filter(k=>!act||act.has(k)).map(k=>Object.assign({id:k,name:bnm[k]},calc(k)))}}catch(e){bcols=undefined}}
return json(res,200,{data:[],report:{bcols,more,mine,from,to,orders:good.length,revenue:sum(good),avg:good.length?sum(good)/good.length:0,cancelled:os.length-good.length,online:{n:on.length,amt:sum(on)},cash:{n:good.length-on.length,amt:sum(good)-sum(on)},delivery:good.filter(o=>o.order_type!=='pickup'&&!o.is_scheduled).length,pickup:good.filter(o=>o.order_type==='pickup'&&!o.is_scheduled).length,scheduled:good.filter(o=>o.is_scheduled).length,complaints:cs.length,complaints_open:cs.filter(c=>c.status!=='closed').length,top_items:Object.entries(sold).sort((x,y)=>y[1]-x[1]).slice(0,10).map(([name,qty])=>({name,qty})),list:os.slice(0,new URL(req.url,'http://local').searchParams.get('full')==='1'?os.length:300).map(o=>({code:o.order_number||o.id,at:o.created_at,total:Number(o.total||0),status:o.order_status,customer:o.customers?.name||'',pay:(pm[String(o.payment_method_id)]||{}).name||(online(o)?'أونلاين':'كاش'),type:o.is_scheduled?'مجدول':(o.order_type==='pickup'?'استلام':'توصيل'),branch:allStaff?(bnm[String(o.branch_id)]||''):undefined})),by_branch:(allStaff&&!focusB)?Object.values(good.reduce((m,o)=>{const k=String(o.branch_id||'-');(m[k]=m[k]||{branch:bnm[k]||'—',orders:0,revenue:0});m[k].orders++;m[k].revenue+=Number(o.total||0);return m},{})).sort((x,y)=>y.revenue-x.revenue):undefined}})
 }
 if(action==='shift'||action==='shift_history'){
   if(action==='shift'){const d=await sb(`shifts?select=*&staff_id=eq.${encodeURIComponent(st.id)}&status=eq.open&order=started_at.desc&limit=1`);let cur=d[0]||null;if(cur){const cfg=await SHF.getShiftConfig();if(cfg.enabled)cur={...cur,auto_end_at:new Date(SHF.shiftLimitAt(cur,cfg)).toISOString()}}return json(res,200,{data:cur})}
   const sp1=new URL(req.url,'http://local').searchParams,f1=String(sp1.get('from')||''),t1=String(sp1.get('to')||''),ymd1=/^\d{4}-\d{2}-\d{2}$/;
   let rq='';
   if(ymd1.test(f1)){const cMid1=d=>{const g=new Date(d+'T00:00:00Z');const h=Number(g.toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24;return new Date(g.getTime()-h*3600e3+(Number(process.env.DAY_START_HOUR)||5)*3600e3)};const to1=ymd1.test(t1)&&t1>=f1?t1:f1;rq=`&started_at=gte.${encodeURIComponent(cMid1(f1).toISOString())}&started_at=lt.${encodeURIComponent(new Date(cMid1(to1).getTime()+864e5).toISOString())}`}
   const d=await sb(`shifts?select=*&staff_id=eq.${encodeURIComponent(st.id)}${rq}&order=started_at.desc&limit=${rq?500:100}`);return json(res,200,{data:d})
 }
 if(['start_shift','end_shift','break_start','break_end'].includes(action)){
   const open=(await sb(`shifts?select=*&staff_id=eq.${encodeURIComponent(st.id)}&status=eq.open&order=started_at.desc&limit=1`))[0];
   if(action==='start_shift'){if(open)return json(res,200,{data:open});{const de=await require('./_dayclose').dayErr();if(de)return fail(res,de[0],de[1])}const d=await sb('shifts',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({staff_id:st.id,branch_id:allStaff?null:st.branch_id,status:'open'})});(async()=>{ const bid=allStaff?null:st.branch_id; if(!bid) return; const n=await sb('complaints?select=id&status=eq.new&branch_id=eq.'+encodeURIComponent(bid)+'&limit=200'); const c=Array.isArray(n)?n.length:0; if(c>0) await require('./_lib').sendPush([{kind:'staff',ids:[st.id],url:'/staff/'}],{title:'MAXS — شكاوى جديدة',body:'فيه '+c+' شكوى جديدة مستنية الرد',tag:'complaint-backlog'}); })().catch(()=>{}); return json(res,200,{data:d[0]})}
   if(!open)return fail(res,400,'مفيش شيفت مفتوح');
   const now=new Date().toISOString();
   // A finished break is stored in shifts.breaks so the shift history can list it (it was only counted in seconds before).
   const withBreak=o=>{const arr=Array.isArray(o.breaks)?o.breaks.slice():[];if(o.break_started_at)arr.push({started_at:o.break_started_at,ended_at:now,duration_seconds:Math.max(0,Math.floor((Date.now()-new Date(o.break_started_at).getTime())/1000))});return arr};
   if(action==='end_shift'){
    // Everything must be settled first: open orders (incl. scheduled ones that are due), complaints, payment receipts waiting review, pending Google reviews.
    // Handover: the first shift to end in the business day (morning) may end with open items, the next one (the receiver) is the final shift and must settle everything.
    let finalShift=true;
    try{const bdr=await sb('business_days?select=started_at&order=started_at.desc&limit=1');const ds=Array.isArray(bdr)&&bdr[0]&&bdr[0].started_at;if(ds){const bq=open.branch_id?`&branch_id=eq.${encodeURIComponent(open.branch_id)}`:'&branch_id=is.null';const prev=await sb(`shifts?select=id&status=eq.closed&staff_id=neq.${encodeURIComponent(st.id)}&ended_at=gte.${encodeURIComponent(ds)}${bq}&limit=1`);finalShift=Array.isArray(prev)&&prev.length>0;}}catch(e){finalShift=true}
    if(finalShift){const br=encodeURIComponent(open.branch_id||st.branch_id||''),bf=allStaff?'':`&branch_id=eq.${br}`,nowIso=encodeURIComponent(new Date().toISOString());
     const cnt=async q=>{const r=await sb(q+'&limit=500');return Array.isArray(r)?r.length:0};
     const [oo,cc,rr,gg]=await Promise.all([
      cnt(`orders?select=id${bf}&order_status=in.(new,preparing,out_for_delivery)&or=(is_scheduled.is.null,is_scheduled.eq.false,scheduled_for.lte.${nowIso})`),
      cnt(`complaints?select=id${bf}&status=in.(new,open,pending,in_progress)`),
      cnt(`orders?select=id${bf}&payment_status=eq.pending_review&order_status=neq.cancelled`),
      cnt(`google_reviews?select=id&status=eq.pending${bf}`).catch(()=>cnt(`google_reviews?select=id&status=eq.pending`))]);
     const why=[];if(oo)why.push(oo+' أوردر لسه مخلصش (جديد أو تحضير أو توصيل)');if(cc)why.push(cc+' شكوى مفتوحة لسه محتاجة رد');if(rr)why.push(rr+' إيصال دفع محتاج مراجعة');if(gg)why.push(gg+' تقييم جوجل في فرعك محتاج مراجعة');
     if(why.length)return fail(res,409,'مينفعش تنهي الشفت دلوقتي: '+why.join(' · '));}
    let breakSec=Number(open.break_seconds||0);if(open.break_started_at)breakSec+=Math.max(0,Date.now()-new Date(open.break_started_at).getTime())/1000;const d=await sb(`shifts?id=eq.${encodeURIComponent(open.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({ended_at:now,status:'closed',break_seconds:Math.floor(breakSec),break_started_at:null,breaks:withBreak(open)})});return json(res,200,{data:d[0]})}
   if(action==='break_start'){if(open.break_started_at)return json(res,200,{data:open});{const de=await require('./_dayclose').dayErr();if(de)return fail(res,de[0],de[1])}const d=await sb(`shifts?id=eq.${encodeURIComponent(open.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({break_started_at:now})});return json(res,200,{data:d[0]})}
   if(action==='break_end'){let bs=Number(open.break_seconds||0);if(open.break_started_at)bs+=Math.max(0,Date.now()-new Date(open.break_started_at).getTime())/1000;const d=await sb(`shifts?id=eq.${encodeURIComponent(open.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({break_started_at:null,break_seconds:Math.floor(bs),breaks:withBreak(open)})});return json(res,200,{data:d[0]})}
 }
 if(action==='edit_menu'){const q=String(new URL(req.url,'http://local').searchParams.get('branch_id')||'');const bid=scopeB||q||focusB||'';return json(res,200,{data:await require('./_orderrequest').editData(bid,new URL(req.url,'http://local').searchParams.get('branches')==='1')})}
 if(action==='order_edit'){const b=await readBody(req);{const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}{const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}const r=await require('./_orderedit').applyOrderEdit(b.id,b,{who:'staff'});if(r.err)return fail(res,r.err[0],r.err[1]);return json(res,200,{ok:true,subtotal:r.subtotal,total:r.total})}
 // «جاهز» (استلام من الفرع) / «خرج للتوصيل» (توصيل): موظف الفرع بيحوّل الأوردر من «جاري التحضير» لـ «خرج»، وده نفس الحالة والإشعار والأرشيف بتوع زرار الموظفين.
 // التغيير بيتم بشرط إن الأوردر لسه «جاري التحضير» (في نفس الاستعلام)، فلو حد غيّره في نفس اللحظة بيترفض بدل ما يتكتب فوقه.
 if(action==='order_ready'&&BU){if(req.method!=='POST')return fail(res,405,'POST only');const b=await readBody(req);if(!b.id)return fail(res,400,'رقم الأوردر مطلوب');
  {const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}
  {const de=await require('./_dayclose').dayErr();if(de)return fail(res,de[0],de[1])}
  {const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}
  {const w=await require('./_deposit').waitErr(b.id);if(w)return fail(res,w[0],w[1])}
  const upd=await sb(`orders?id=eq.${encodeURIComponent(b.id)}&order_status=eq.preparing`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({order_status:'out_for_delivery',out_for_delivery_at:new Date().toISOString()})});
  if(!Array.isArray(upd)||!upd.length)return fail(res,409,'حالة الأوردر اتغيّرت — حدّث الصفحة');
  await notifyOrderStatus(b.id,'out_for_delivery');return json(res,200,{ok:true})}
 // مجموعة التوصيل (كفر الشيخ = الخليفه + الجامعه): الفرع الحالي للتوصيل + تحويل كل المناطق + تغيير فرع أوردر قبل الاستلام.
 if(action==='delivery_group'){const _vb=(typeof viewB!=='undefined'&&viewB)?viewB:null;const [_d,_pr]=await Promise.all([require('./_delivery').summary(),_vb?sb(`branches?select=id,name,pickup_paused&id=eq.${encodeURIComponent(_vb)}`).catch(()=>null):null]);const _r0=Array.isArray(_pr)?_pr[0]:null;return json(res,200,{data:_d,pickup:_r0?{id:String(_r0.id),name:_r0.name,paused:_r0.pickup_paused===true}:null})}
 if(action==='delivery_switch'&&req.method==='POST'){const b=await readBody(req);const DLV=require('./_delivery');const g=await DLV.groupOfBranch(b.branch_id);if(!g)return fail(res,400,'الفرع ده مش في مجموعة توصيل');await DLV.setCurrent(g.name,b.branch_id);return json(res,200,{ok:true,current:String(b.branch_id)})}
 if(action==='delivery_areas'){return json(res,200,{data:await require('./_delivery').areasOf()})}
 if(action==='area_route'&&req.method==='POST'){const b=await readBody(req);await require('./_delivery').setAreaRoute(b.area_id,b.branch_id);return json(res,200,{ok:true})}
 if(action==='order_branch'&&req.method==='POST'){const b=await readBody(req);{const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}{const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}const r=await require('./_delivery').transferOrder(b.id,b.branch_id,st.name);return json(res,200,{ok:true,data:r})}
 if(action==='order_restore'){const b=await readBody(req);{const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}{const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}const rb=id=>encodeURIComponent(id);const base={order_status:'preparing',delivered_at:null,out_for_delivery_at:null};const cur=(await sb(`orders?select=preparing_started_at&id=eq.${rb(b.id)}&limit=1`).catch(()=>[]))[0]||{};base.preparing_started_at=cur.preparing_started_at||new Date().toISOString();const flt=`orders?id=eq.${rb(b.id)}&order_status=in.(delivered,done,out_for_delivery)`;try{await sb(flt,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({...base,restored_at:new Date().toISOString()})})}catch(e){await sb(flt,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({...base,preparing_started_at:new Date().toISOString()})})};return json(res,200,{ok:true})}
 if(action==='order_confirm'||action==='order_status'){const b=await readBody(req);const status=b.status||'preparing';if(!ORDER_STATUSES.includes(status))return fail(res,400,'حالة غير مسموحة');if(status==='preparing'&&curShift&&curShift.break_started_at)return fail(res,423,'إنت في استراحة — ارجع من الاستراحة الأول علشان تستلم أوردر');{const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}{const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}{const w=await require('./_deposit').waitErr(b.id);if(w)return fail(res,w[0],w[1])}if(status==='preparing'){const why=await receiveGate(b.id);if(why)return fail(res,409,why)}const patch={order_status:status};const now=new Date().toISOString();if(status==='preparing'){patch.preparing_started_at=now;patch.handled_by=st.id;}if(status==='out_for_delivery')patch.out_for_delivery_at=now;if(status==='delivered')patch.delivered_at=now;if(status==='cancelled'&&typeof b.reason==='string'&&b.reason.trim())patch.notes=b.reason.trim().slice(0,300);if(status==='cancelled')await require('./_cancelby').patchCancelled(`orders?id=eq.${encodeURIComponent(b.id)}`,patch,'staff');else await sb(`orders?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});if(status==='cancelled')await require('./_orderpoints').reverseOrderPoints(b.id,{refundUsed:false}).catch(e=>console.error('cancel points',e.message));if(status==='cancelled'){try{await require('./_reviewrestore').restoreReviewDiscount(b.id)}catch(e){console.error('cancel review',e.message)}}await notifyOrderStatus(b.id,status);return json(res,200,{ok:true})}
 if(action==='complaint_take'){const b=await readBody(req);{const g=await complaintInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}const d=await sb(`complaints?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({assigned_to:st.id,status:'in_progress'})});return json(res,200,{data:d[0]})}
 if(action==='complaint_seen'&&req.method==='POST'){const b=await readBody(req);{const g=await complaintInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}await require('./_seen')(b.id,b.at);return json(res,200,{ok:true})}
 if(action==='complaint_message'){const b=await readBody(req);{const g=await complaintInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}const out=await appendChat(String(b.id||''),{type:'staff',text:String(b.text||''),at:new Date().toISOString()});if(out)require('./_cmpnotify').notifyCustomerReply(b.id,b.text,'text');return json(res,200,{data:out})}
 if(action==='close_complaint'){const b=await readBody(req);{const g=await complaintInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}await sb(`complaints?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'closed',closed_at:new Date().toISOString()})});return json(res,200,{ok:true})}
 if(action==='google_reviews'){
  const plain='google_reviews?select=*&status=eq.pending&order=created_at.desc&limit=100';
  // Each branch sees only its own reviews. Old ones never linked to a branch show to all-branches staff / call center / admin only.
  const d=viewB?await sb(plain+`&branch_id=eq.${encodeURIComponent(viewB)}`).catch(()=>[]):await sb(plain);
  return json(res,200,{data:d})}
 if(action==='google_review_action'){const b=await readBody(req);const rv=(await sb(`google_reviews?select=*&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];if(!rv)return fail(res,404,'التقييم غير موجود');if(scopeB&&String(rv.branch_id||'')!==String(scopeB))return fail(res,403,'التقييم ده مش تابع لفرعك');const approved=!!b.approved;const upd={status:approved?'approved':'rejected',reviewed_by:st.id,reviewed_at:new Date().toISOString()};const out=await sb(`google_reviews?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(upd)});return json(res,200,{data:out[0]})}
 if(action==='deposit_decide'&&req.method==='POST'){const b=await readBody(req);if(!b.id)return fail(res,400,'رقم الأوردر مطلوب');{const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}const r=await require('./_deposit').decide({orderId:b.id,approved:!!b.approved,reason:b.reason,by:st.name||st.id});if(r.err)return fail(res,r.err[0],r.err[1]);return json(res,200,{ok:true,status:r.status})}
 if(action==='payment_review'){
   if(req.method==='POST'){
     const b=await readBody(req); if(!b.id)return fail(res,400,'رقم الأوردر مطلوب');
     {const g=await orderInScope(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}
     {const cur=(await sb(`orders?select=payment_status&id=eq.${encodeURIComponent(b.id)}&limit=1`).catch(()=>[]))[0]; if(cur&&cur.payment_status!=='pending_review')return fail(res,409,'الإيصال ده اتراجع قبل كده');}
      const approved=!!b.approved; const patch={payment_status:approved?'confirmed':'rejected'}; if(!approved)patch.order_status='cancelled';
     const out=approved?await sb(`orders?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)}):await require('./_cancelby').patchCancelled(`orders?id=eq.${encodeURIComponent(b.id)}`,patch,'receipt_rejected','return=representation');
     if(!approved)await require('./_orderpoints').reverseOrderPoints(b.id,{refundUsed:false}).catch(e=>console.error('cancel points',e.message));
     if(!approved){try{await require('./_reviewrestore').restoreReviewDiscount(b.id)}catch(e){console.error('cancel review',e.message)}}
     await notifyOrderStatus(b.id,approved?'payment_confirmed':'cancelled');
     return json(res,200,{data:out[0]});
   }
   const q=`orders?select=id,order_number,customers(name,phone),branches(name),total,payment_status,payment_screenshot_url,created_at&payment_status=eq.pending_review&order=created_at.asc&limit=100${viewB?`&branch_id=eq.${encodeURIComponent(viewB)}`:''}`;const d=await sb(q);return json(res,200,{data:d})
 }
 return fail(res,404,'Unknown action');
}catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}};
async function readBody(req){if(req.__body)return req.__body;const b=await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)});req.__body=b;return b}