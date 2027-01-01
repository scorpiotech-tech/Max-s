const {limitClear,json,fail,sb,auth,issue,checkCode,hashCode,upgradeCode,codeStamp,stampOk,getMenu,rateLimit,allBranchId,weakCode}=require('./_lib');const {notifyOrderStatus,getState,businessDay,first}=require('./_lib');const {nextOrderNumber}=require('./_ordernum');const SCH=require('./_sched');const {priceItems,PriceError}=require('./_pricing');
const appendChat=async(rawId,msg)=>{
  // Atomic append in Postgres (supabase/2026-10-07_complaint_chat.sql); falls back to the old read-then-write if that SQL was not run yet.
  try{const r=await sb('rpc/append_complaint_chat',{method:'POST',body:JSON.stringify({p_id:rawId,p_msg:[msg]})}); if(Array.isArray(r))return r[0]||null}
  catch(e){if(!(e.status===404||/append_complaint_chat|PGRST202/.test(String(e.message)+JSON.stringify(e.data||''))))throw e}
  const id=encodeURIComponent(rawId); const d=(await sb(`complaints?select=chat&id=eq.${id}&limit=1`))[0]; if(!d)return null;
  const chat=Array.isArray(d.chat)?d.chat:[]; chat.push(msg);
  const out=await sb(`complaints?id=eq.${id}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({chat,status:'in_progress'})}); return out[0]||null;
};
const sbAllRows=async(path,max=100000)=>{const out=[];for(let off=0;off<max;off+=1000){const r=await sb(`${path}&limit=1000&offset=${off}`);out.push(...r);if(r.length<1000)break}return out};

// الأصناف على دفعات (80 أوردر): الطلب الواحد الكبير كان بيفشل/بيتقطع بصمت فالأوردرات تطلع من غير أصناف
const orderItemsFor=async d=>{const out=[];for(let i=0;i<d.length;i+=80){const part=d.slice(i,i+80).map(o=>encodeURIComponent(o.id)).join(',');try{out.push(...await sb(`order_items?select=*&order_id=in.(${part})&limit=5000`))}catch(e){console.error('order_items chunk',e.message)}}return out};
const cairoMidnight=d=>{const g=new Date(d+'T00:00:00Z');const h=Number(g.toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24;return new Date(g.getTime()-h*3600e3+DAY_H*3600e3)};
const DAY_H=Number(process.env.DAY_START_HOUR)||5;   // يوم العمل بيبدأ الساعة دي بتوقيت القاهرة (مش 12 بالليل)
const cairoDay=d=>new Date(new Date(d).getTime()-DAY_H*3600e3).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
const cairoTodayStart=()=>cairoMidnight(cairoDay(new Date()));
// ?from=YYYY-MM-DD&to=YYYY-MM-DD (Cairo days, inclusive) -> UTC instants, or null when not given.
function ccRange(req){
  const sp=new URL(req.url,'http://local').searchParams, ymd=/^\d{4}-\d{2}-\d{2}$/;
  const from=String(sp.get('from')||''); let to=String(sp.get('to')||'');
  if(!ymd.test(from))return null; if(!ymd.test(to)||to<from)to=from;
  if((new Date(to)-new Date(from))>366*864e5)return null;
  return {a:cairoMidnight(from).toISOString(), b:new Date(cairoMidnight(to).getTime()+864e5).toISOString(), from, to};
}
const ccRangeQ=(r,col='created_at')=>r?`&${col}=gte.${encodeURIComponent(r.a)}&${col}=lt.${encodeURIComponent(r.b)}`:'';
// Orders list: filter by business day (an order placed after midnight still belongs to the previous business day); orders without business_date fall back to the Cairo time range.
const ccRangeBD=r=>r?`&or=(and(business_date.gte.${r.from},business_date.lte.${r.to}),and(business_date.is.null,created_at.gte.${encodeURIComponent(r.a)},created_at.lt.${encodeURIComponent(r.b)}))`:'';
async function reportExtras(scopeB,sp){
  const ymd=/^\d{4}-\d{2}-\d{2}$/;
  const today=cairoDay(new Date());
  let from=String(sp&&sp.get('from')||''), to=String(sp&&sp.get('to')||'');
  if(!ymd.test(from)||!ymd.test(to)||from>to||(new Date(to)-new Date(from))>366*864e5){ to=today; from=cairoDay(new Date(Date.now()-29*864e5)); }
  try{
    const a=encodeURIComponent(cairoMidnight(from).toISOString()), b=encodeURIComponent(new Date(cairoMidnight(to).getTime()+864e5).toISOString());
    const bq=scopeB?`&branch_id=eq.${encodeURIComponent(scopeB)}`:'', ob=scopeB?`&orders.branch_id=eq.${encodeURIComponent(scopeB)}`:'';
    const bad=['cancelled','rejected','awaiting_deposit','awaiting_approval','awaiting_payment'];
    const [items,orders,branchRows]=await Promise.all([
      sbAllRows(`order_items?select=name_snapshot,qty,price_snapshot,old_price_snapshot,orders!inner(created_at,order_status,branch_id)&orders.created_at=gte.${a}&orders.created_at=lt.${b}${ob}&order=id.asc`).catch(()=>sbAllRows(`order_items?select=name_snapshot,qty,orders!inner(created_at,order_status,branch_id)&orders.created_at=gte.${a}&orders.created_at=lt.${b}${ob}&order=id.asc`).catch(()=>[])),
      sbAllRows(`orders?select=created_at,order_status,branch_id,total,business_date,is_scheduled,discount,delivery_fee,order_type,preparing_started_at,delivered_at&created_at=gte.${a}&created_at=lt.${b}${bq}&order=id.asc`).catch(()=>[]),
      sb('branches?select=id,name&order=name.asc').catch(()=>[])]);
    // Employee + deposit + cancel-reason + customer-request numbers (optional columns: without the deposit / cancelled_by SQL these just come back empty).
    const [exO,exR,staffRows0]=await Promise.all([
      sbAllRows(`orders?select=handled_by,branch_id,order_status,total,created_at,preparing_started_at,delivered_at,deposit_status,deposit_amount,cancelled_by&created_at=gte.${a}&created_at=lt.${b}${bq}&order=id.asc`).catch(()=>[]),
      sbAllRows(`order_requests?select=status,branch_id&created_at=gte.${a}&created_at=lt.${b}${bq}&order=id.asc`).catch(()=>[]),
      sb('staff?select=id,name,branch_id&order=name.asc').catch(()=>[])]);
    const nameB=Object.fromEntries((branchRows||[]).map(x=>[String(x.id),x.name]));
    const more={deposit_pending:exO.filter(x=>x.deposit_status==='pending').length,deposit_approved:exO.filter(x=>x.deposit_status==='approved').length,deposit_rejected:exO.filter(x=>x.deposit_status==='rejected').length,deposit_amount:exO.filter(x=>x.deposit_status==='approved').reduce((t,x)=>t+Number(x.deposit_amount||0),0),cancelled_by_customer:exO.filter(x=>x.order_status==='cancelled'&&x.cancelled_by==='customer').length,cancelled_by_staff:exO.filter(x=>x.order_status==='cancelled'&&['staff','callcenter'].includes(x.cancelled_by)).length,cancelled_by_review:exO.filter(x=>x.order_status==='cancelled'&&['receipt_rejected','deposit_rejected'].includes(x.cancelled_by)).length,requests:exR.length,requests_new:exR.filter(x=>x.status==='new').length};
    const by_staff=(staffRows0||[]).filter(st=>!scopeB||String(st.branch_id||'')===String(scopeB)||!st.branch_id).map(st=>{const mine=exO.filter(o=>String(o.handled_by)===String(st.id)), g=mine.filter(o=>!bad.includes(o.order_status)), acc=g.filter(o=>o.preparing_started_at).map(o=>(new Date(o.preparing_started_at)-new Date(o.created_at))/60000).filter(m=>Number.isFinite(m)&&m>=0&&m<1440);
      return {id:st.id,name:st.name,branch_name:nameB[String(st.branch_id)]||'',orders:g.length,delivered:g.filter(o=>['delivered','done'].includes(o.order_status)).length,revenue:Math.round(g.reduce((t,o)=>t+Number(o.total||0),0)),cancelled:mine.length-g.length,avg_accept_min:acc.length?Math.round(acc.reduce((t,x)=>t+x,0)/acc.length):0};}).filter(x=>x.orders||x.cancelled).sort((x,y)=>y.orders-x.orders);
    const sold={}, soldAmt={}, discQty={}; let menuDisc=0; for(const r of items){ if(r.orders&&bad.includes(r.orders.order_status))continue; const n=String(r.name_snapshot||'').trim(); if(n){sold[n]=(sold[n]||0)+Number(r.qty||1); soldAmt[n]=(soldAmt[n]||0)+Number(r.price_snapshot||0)*Number(r.qty||1); const sv=Number(r.old_price_snapshot||0)-Number(r.price_snapshot||0); if(sv>0){menuDisc+=sv*Number(r.qty||1); discQty[n]=(discQty[n]||0)+Number(r.qty||1);} } }
    const top_items=Object.entries(sold).sort((x,y)=>y[1]-x[1]).slice(0,300).map(([name,qty])=>({name,qty,amount:Math.round(soldAmt[name]||0),discounted_qty:discQty[name]||0}));
    const hrs=Array(24).fill(0); for(const o of orders){ if(bad.includes(o.order_status))continue; hrs[Number(new Date(o.created_at).toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}))%24]++; }
    const peak_hours=hrs.map((count,hour)=>({hour,count})).filter(x=>x.count>0).sort((x,y)=>y.count-x.count).slice(0,3);
    // Daily sales per branch (business day when stored, otherwise the Cairo calendar day).
    const nameOf=Object.fromEntries((branchRows||[]).map(x=>[String(x.id),x.name]));
    const dayMap={}, totMap={};
    for(const o of orders){
      if(bad.includes(o.order_status))continue;
      const d=o.business_date||cairoDay(o.created_at), bid=String(o.branch_id||'');
      const t=Number(o.total||0);
      const row=(dayMap[d]=dayMap[d]||{date:d,orders:0,revenue:0,scheduled:0,branches:{}});
      row.orders++; row.revenue+=t; if(o.is_scheduled)row.scheduled++;
      const bb=(row.branches[bid]=row.branches[bid]||{id:bid,name:nameOf[bid]||'—',orders:0,revenue:0}); bb.orders++; bb.revenue+=t;
      const tt=(totMap[bid]=totMap[bid]||{id:bid,name:nameOf[bid]||'—',orders:0,revenue:0}); tt.orders++; tt.revenue+=t;
    }
    const branch_daily=Object.values(dayMap).sort((x,y)=>y.date.localeCompare(x.date)).map(r=>({...r,branches:Object.values(r.branches).sort((x,y)=>y.revenue-x.revenue)}));
    const branch_totals=Object.values(totMap).sort((x,y)=>y.revenue-x.revenue);
    // Peak hours as a full 24h histogram too (so the UI can draw it), still counting only real orders.
    const hours_all=hrs.map((count,hour)=>({hour,count}));
    const good=orders.filter(o=>!bad.includes(o.order_status)), sumF=f=>good.reduce((a,o)=>a+Number(f(o)||0),0);
    const mins=(arr,f)=>{const v=arr.map(f).filter(m=>Number.isFinite(m)&&m>=0&&m<24*60);return v.length?Math.round(v.reduce((a,x)=>a+x,0)/v.length):0};
    const summary={orders:good.length,revenue:sumF(o=>o.total),avg_order:good.length?Math.round(sumF(o=>o.total)/good.length):0,scheduled:good.filter(o=>o.is_scheduled).length,delivery_orders:good.filter(o=>o.order_type!=='pickup').length,pickup_orders:good.filter(o=>o.order_type==='pickup').length,cancelled:orders.length-good.length,menu_discount:Math.round(menuDisc*100)/100,other_discount:sumF(o=>o.discount),delivery_fees:sumF(o=>o.delivery_fee),avg_accept_min:mins(good.filter(o=>o.preparing_started_at),o=>(new Date(o.preparing_started_at)-new Date(o.created_at))/60000),avg_receive_min:mins(good.filter(o=>o.delivered_at),o=>(new Date(o.delivered_at)-new Date(o.created_at))/60000)};
    return {top_items,peak_hours,hours_all,branch_daily,branch_totals,summary,more,by_staff,from,to};
  }catch(e){return {top_items:[],peak_hours:[],hours_all:[],branch_daily:[],branch_totals:[],from,to}}
}
module.exports=async function(req,res){
 try{
  if(req.method==='OPTIONS'){res.statusCode=204;return res.end()}
  const action=new URL(req.url,'http://local').searchParams.get('action');
  if(action==='login'){
   if(!await rateLimit(req,res,'callcenter_login',10,10*60*1000))return;
   const b=await readBody(req),phone=String(b.phone||'').replace(/\D/g,''),code=String(b.code||'');
   const rows=await sb(`callcenter_managers?select=*&phone=eq.${encodeURIComponent(phone)}&active=eq.true&limit=1`);const m=rows[0];
   if(!m||!checkCode(code,m.code_hash))return fail(res,401,'رقم التليفون أو الكود غلط');
   const ch=await upgradeCode('callcenter_managers',m.id,code,m.code_hash);return json(res,200,{token:issue('callcenter',m.id,{cs:codeStamp(ch)})});
  }
  const me=auth(req,'callcenter'); if(!me)return fail(res,401,'انتهت الجلسة');
  const rows=await sb(`callcenter_managers?select=*&id=eq.${encodeURIComponent(me.id)}&active=eq.true&limit=1`);const manager=rows[0];if(!manager||!stampOk(me,manager))return fail(res,401,'الحساب غير متاح');
  const ALLB=await allBranchId();if(ALLB&&String(manager.branch_id)===ALLB)manager.branch_id=null;
  const perms=manager.permissions||{}; const has=p=>perms[p]===true;
  await require('./_audit').hook(req,res,'callcenter',{id:manager.id,name:manager.name,branch_id:manager.branch_id||null},action);
  const scopeRaw=manager.branch_id||new URL(req.url,'http://local').searchParams.get('branch_id')||'';
  // scopeB = the ONE branch this request is limited to ('' = all branches). A branch manager is always locked to his own branch;
  // an all-branches manager who picked a branch in the screen (the browser adds ?branch_id= to every call) works on that branch only.
  const scopeB=(ALLB&&String(scopeRaw)===String(ALLB))?'':scopeRaw;
  const outOfScope=(branchId)=>!!scopeB&&String(branchId||'')!==String(scopeB);
  // Order / complaint touched by id: it must exist and belong to the selected branch.
  const orderInScopeCC=async id=>{const o=(await sb(`orders?select=id,branch_id&id=eq.${encodeURIComponent(String(id||''))}&limit=1`).catch(()=>[]))[0];if(!o)return {err:[404,'الأوردر غير موجود']};if(outOfScope(o.branch_id))return {err:[403,'الطلب خارج الفرع المختار']};return {o}};
  const complaintInScopeCC=async id=>{const c=(await sb(`complaints?select=id,branch_id&id=eq.${encodeURIComponent(String(id||''))}&limit=1`).catch(()=>[]))[0];if(!c)return {err:[404,'الشكوى غير موجودة']};if(scopeB&&![String(scopeB),String(ALLB||'')].includes(String(c.branch_id||'')))return {err:[403,'الشكوى خارج الفرع المختار']};return {c}};
  const CC_ORDER_STATUSES=['preparing','out_for_delivery','delivered'];
  // اليوم مقفول (بعد "إنهاء اليوم"): مفيش أي تعديل لحد "بداية يوم عمل" — السيرفر هو اللي بيمنع، مش الشاشة بس.
  if(req.method==='POST'&&['order_status','order_cancel','order_edit','order_restore','order_create_scheduled','order_reschedule','deposit_decide','request_update','complaint_reply','complaint_close','review_decide','branch_message_send','order_branch'].includes(action)){const de=await require('./_dayclose').dayErr();if(de)return fail(res,de[0],de[1])}
  if(action==='me'){
   let branch=null;if(manager.branch_id){const br=await sb(`branches?select=*&id=eq.${encodeURIComponent(manager.branch_id)}&limit=1`).catch(()=>[]);branch=br[0]||null}
   return json(res,200,{manager:{id:manager.id,name:manager.name,phone:manager.phone,branch_id:manager.branch_id,branch_name:branch?.name||null,permissions:perms}});
  }
  if(action==='menu'){
   if(!(has('menu')||has('menu_toggle')))return fail(res,403,'مفيش صلاحية للمنيو');
   const m=await getMenu();return json(res,200,{data:{items:m.items,categories:m.categories,newDays:m.newDays}});
  }
  if(action==='menu_item_toggle'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية لتشغيل/إيقاف المنيو');
   const b=await readBody(req);
   // Branch-scoped stop: a branch manager (or a branch picked in the call center) stops/starts the item in THAT branch only.
   const ALLBx=await allBranchId(); const pickB=x=>{x=String(x||'');return x&&x!==String(ALLBx||'')?x:''};
   const brId=pickB(manager.branch_id)||pickB(b.branch_id);
   if(brId&&b.id){
    if(b.active===false) await sb('branch_item_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({branch_id:brId,item_id:String(b.id)})});
    else await sb(`branch_item_stops?branch_id=eq.${encodeURIComponent(brId)}&item_id=eq.${encodeURIComponent(b.id)}`,{method:'DELETE'});
    return json(res,200,{ok:true,scope:'branch',branch_id:brId});
   }
   await sb(`menu_items?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:b.active!==false})});return json(res,200,{ok:true});
  }
  if(action==='new_badge_set'){
   if(!(has('menu_toggle')||has('menu')))return fail(res,403,'مفيش صلاحية للمنيو');
   const b=await readBody(req);
   try{return json(res,200,await require('./_stops').setNewBadge({item_id:b.item_id,mode:b.mode,days:b.days}))}
   catch(e){if(e.name==='Error'&&e.status)return fail(res,e.status,e.message);throw e}
  }
  if(action==='menu_bulk_stop'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية لتشغيل/إيقاف المنيو');
   const b=await readBody(req);
   const ALLBy=await allBranchId(); const pickBy=x=>{x=String(x||'');return x&&x!==String(ALLBy||'')?x:''};
   const brId=pickBy(manager.branch_id)||pickBy(b.branch_id);
   try{const out=await require('./_stops').bulkStop({scope:b.scope,category_id:b.category_id,item_ids:b.item_ids,what:b.what,active:b.active,branchId:brId});return json(res,200,{ok:true,scope:brId?'branch':'all',branch_id:brId,...out})}
   catch(e){if(e.name==='Error'&&e.status)return fail(res,e.status,e.message);throw e}
  }
  if(action==='cat_discounts'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية للمنيو');
   let rows=[];try{rows=await sb('category_discounts?select=id,category_id,percent,start_date,end_date,branch_id,active,created_at&order=id.desc&limit=2000')}catch(e){return fail(res,500,'جدول الخصومات مش موجود — شغّل ملف SQL الجديد على Supabase الأول')}
   const mine=String(manager.branch_id||'');if(mine)rows=rows.filter(r=>r.branch_id==='*'||String(r.branch_id)===mine);
   return json(res,200,{data:rows.map(r=>({id:r.id,category_id:r.category_id,percent:Number(r.percent),start:r.start_date||'',end:r.end_date||'',branch_id:r.branch_id,active:r.active!==false,own:r.branch_id!=='*'||!mine}))});
  }
  if(action==='cat_discount_save'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية للمنيو');
   const b=await readBody(req),ymd=/^\d{4}-\d{2}-\d{2}$/,percent=Number(b.percent);
   if(!b.category_id)return fail(res,400,'اختار القسم');
   if(!(percent>0&&percent<=90))return fail(res,400,'النسبة لازم تكون من 1 لـ 90');
   const st=ymd.test(String(b.start||''))?String(b.start):null,en=ymd.test(String(b.end||''))?String(b.end):null;
   if(st&&en&&en<st)return fail(res,400,'تاريخ النهاية قبل البداية');
   const cat=await first(`menu_categories?select=id&id=eq.${encodeURIComponent(b.category_id)}`);if(!cat)return fail(res,400,'القسم غير موجود');
   const ALLBd=await allBranchId();const pickBd=x=>{x=String(x||'');return x&&x!=='*'&&x!==String(ALLBd||'')?x:''};
   const brId=pickBd(manager.branch_id)||pickBd(b.branch_id)||'*';
   if(manager.branch_id&&brId==='*')return fail(res,403,'مينفعش تعمل خصم لكل الفروع من حساب فرع');
   const row={category_id:String(b.category_id),percent,start_date:st,end_date:en,branch_id:brId,active:b.active!==false};
   try{
    if(b.id){const old=await first(`category_discounts?select=id,branch_id&id=eq.${encodeURIComponent(b.id)}`);if(!old)return fail(res,404,'الخصم غير موجود');if(manager.branch_id&&String(old.branch_id)!==String(manager.branch_id))return fail(res,403,'الخصم ده مش بتاع فرعك');await sb(`category_discounts?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)})}
    else await sb('category_discounts',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});
   }catch(e){return fail(res,500,'تعذر حفظ الخصم — اتأكد إنك شغّلت ملف SQL الجديد')}
   return json(res,200,{ok:true});
  }
  if(action==='cat_discount_delete'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية للمنيو');
   const b=await readBody(req);const old=await first(`category_discounts?select=id,branch_id&id=eq.${encodeURIComponent(b.id||'')}`);if(!old)return fail(res,404,'الخصم غير موجود');
   if(manager.branch_id&&String(old.branch_id)!==String(manager.branch_id))return fail(res,403,'الخصم ده مش بتاع فرعك');
   await sb(`category_discounts?id=eq.${encodeURIComponent(old.id)}`,{method:'DELETE'});return json(res,200,{ok:true});
  }
  if(action==='note_stops'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية للمنيو');
   let rows=[];try{rows=await sb('order_note_stops?select=kind,target_id,branch_id&limit=5000')}catch(e){return fail(res,500,'جدول إيقاف الملاحظات مش موجود — شغّل ملف SQL الجديد على Supabase الأول')}
   const mine=String(manager.branch_id||'');if(mine)rows=rows.filter(r=>r.branch_id==='*'||String(r.branch_id)===mine);
   return json(res,200,{data:rows.map(r=>({kind:r.kind,target_id:r.target_id,branch_id:r.branch_id}))});
  }
  if(action==='note_stop_set'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية للمنيو');
   const b=await readBody(req),kind=String(b.kind||''),target=kind==='branch'?'':String(b.target_id||'');
   if(!['branch','category','item','offer'].includes(kind)||(kind!=='branch'&&!target))return fail(res,400,'بيانات الإيقاف غير صحيحة');
   const ALLBn=await allBranchId();const pickBn=x=>{x=String(x||'');return x&&x!=='*'&&x!==String(ALLBn||'')?x:''};
   const brId=pickBn(manager.branch_id)||pickBn(b.branch_id)||'*';
   if(manager.branch_id&&brId==='*')return fail(res,403,'مينفعش توقف لكل الفروع من حساب فرع');
   try{
    if(b.stopped!==false)await sb('order_note_stops?on_conflict=kind,target_id,branch_id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({kind,target_id:target,branch_id:brId})});
    else await sb(`order_note_stops?kind=eq.${encodeURIComponent(kind)}&target_id=eq.${encodeURIComponent(target)}&branch_id=eq.${encodeURIComponent(brId)}`,{method:'DELETE'});
   }catch(e){return fail(res,500,'تعذر الحفظ — اتأكد إنك شغّلت ملف SQL الجديد')}
   return json(res,200,{ok:true,scope:brId==='*'?'all':'branch'});
  }
  if(action==='size_stop'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية لتشغيل/إيقاف المنيو');
   const b=await readBody(req);
   const ALLBs=await allBranchId(); const pickBs=x=>{x=String(x||'');return x&&x!==String(ALLBs||'')?x:''};
   const brId=pickBs(manager.branch_id)||pickBs(b.branch_id);
   try{const out=await require('./_stops').setSizeStop({size_id:b.size_id,active:b.active,branchId:brId});return json(res,200,{ok:true,scope:brId?'branch':'all',branch_id:brId,...out})}
   catch(e){if(e.name==='Error'&&e.status)return fail(res,e.status,e.message);throw e}
  }
  if(action==='flavor_stop'){
   if(!has('menu_toggle'))return fail(res,403,'مفيش صلاحية لتشغيل/إيقاف المنيو');
   const b=await readBody(req);
   const ALLBf=await allBranchId(); const pickBf=x=>{x=String(x||'');return x&&x!==String(ALLBf||'')?x:''};
   const brId=pickBf(manager.branch_id)||pickBf(b.branch_id);
   try{const out=await require('./_stops').setFlavorStop({flavor_id:b.flavor_id,active:b.active,branchId:brId});return json(res,200,{ok:true,scope:brId?'branch':'all',branch_id:brId,...out})}
   catch(e){if(e.name==='Error'&&e.status)return fail(res,e.status,e.message);throw e}
  }
  if(action==='offer_stop'){
   if(!has('offers'))return fail(res,403,'مفيش صلاحية للعروض');
   const b=await readBody(req);
   const ALLBo=await allBranchId(); const pickBo=x=>{x=String(x||'');return x&&x!==String(ALLBo||'')?x:''};
   const brId=pickBo(manager.branch_id)||pickBo(b.branch_id);
   try{const ST=require('./_stops');const out=b.offer_flavor_id?await ST.setOfferFlavorStop({offer_id:b.offer_id,flavor_id:b.offer_flavor_id,active:b.active,branchId:brId}):await ST.setOfferStop({offer_id:b.offer_id,size_id:b.offer_size_id||'',active:b.active,branchId:brId});return json(res,200,{ok:true,scope:brId?'branch':'all',branch_id:brId,...out})}
   catch(e){if(e.name==='Error'&&e.status)return fail(res,e.status,e.message);throw e}
  }
  if(action==='offers_spice_stop'){
   if(!has('offers'))return fail(res,403,'مفيش صلاحية للعروض');
   const b=await readBody(req);
   const ALLBq=await allBranchId(); const pickBq=x=>{x=String(x||'');return x&&x!==String(ALLBq||'')?x:''};
   const brId=pickBq(manager.branch_id)||pickBq(b.branch_id);
   try{const out=await require('./_stops').bulkOfferSpice({what:b.what,offer_ids:b.offer_ids,active:b.active,branchId:brId});return json(res,200,{ok:true,scope:brId?'branch':'all',branch_id:brId,...out})}
   catch(e){if(e.name==='Error'&&e.status)return fail(res,e.status,e.message);throw e}
  }
  if(action==='menu_save'){
   if(!has('menu'))return fail(res,403,'مفيش صلاحية لحفظ المنيو');
   const b=await readBody(req); const item= b.item||b;
   if(!item.id)return fail(res,400,'الصنف مطلوب');
   const patch={};if(item.name!==undefined)patch.name=String(item.name);if(item.nameEn!==undefined||item.name_en!==undefined)patch.name_en=String(item.nameEn??item.name_en??'');if(item.description!==undefined)patch.description=String(item.description);if(item.price!==undefined)patch.price=Number(item.price||0);if(item.prices!==undefined&&item.prices&&typeof item.prices==='object')patch.prices=item.prices;if(item.active!==undefined)patch.active=item.active!==false;if(!Object.keys(patch).length)return fail(res,400,'مفيش بيانات للحفظ');
   await sb(`menu_items?id=eq.${encodeURIComponent(item.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});
   return json(res,200,{ok:true,data:(await getMenu()).items.find(x=>String(x.id)===String(item.id))||null});
  }
  if(action==='item_options_save'){
   if(!has('menu'))return fail(res,403,'مفيش صلاحية لحفظ المنيو');
   const b=await readBody(req);
   const clean=l=>(Array.isArray(l)?l:[]).slice(0,60).map(x=>({id:String(x&&x.id||''),price:Number(x&&x.price)})).filter(x=>x.id);
   const sizes=clean(b.sizes), flavors=clean(b.flavors);
   if(!sizes.length&&!flavors.length)return fail(res,400,'مفيش بيانات للحفظ');
   if([...sizes,...flavors].some(x=>!Number.isFinite(x.price)||x.price<0||x.price>100000))return fail(res,400,'السعر غير صحيح');
   const itemId=String(b.item_id||'');if(!itemId)return fail(res,400,'الصنف مطلوب');
   const enc=encodeURIComponent;
   // Only touch rows that really belong to this item.
   for(const z of sizes)await sb(`item_sizes?id=eq.${enc(z.id)}&item_id=eq.${enc(itemId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({extra_price:z.price})});
   for(const f of flavors)await sb(`item_flavors?id=eq.${enc(f.id)}&item_id=eq.${enc(itemId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({extra_price:f.price})});
   return json(res,200,{ok:true,data:(await getMenu()).items.find(x=>String(x.id)===itemId)||null});
  }
  if(action==='branches'){
   if(!has('branches'))return fail(res,403,'مفيش صلاحية للفروع');const d=await sb('branches?select=*&order=name.asc');return json(res,200,{data:d});
  }
  if(action==='branch_toggle'){
   if(!has('branches'))return fail(res,403,'مفيش صلاحية للفروع');const b=await readBody(req);await sb(`branches?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:b.active!==false})});return json(res,200,{ok:true});
  }
  if(action==='branch_save'){
   if(!has('branches'))return fail(res,403,'مفيش صلاحية للفروع');const b=await readBody(req);if(!String(b.name||'').trim())return fail(res,400,'اسم الفرع مطلوب');const exists=b.id?(await sb(`branches?select=id&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0]:null;if(exists){const patch={name:String(b.name).trim()};if(b.url!==undefined||b.map_url!==undefined)patch.map_url=String(b.url??b.map_url??'');if(b.show_customer!==undefined)patch.show_customer=b.show_customer!==false;if(b.show_staff!==undefined)patch.show_staff=b.show_staff!==false;await sb(`branches?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});return json(res,200,{ok:true,data:{id:b.id,...patch}});}const row={id:String(b.id||`branch-${Date.now()}`),name:String(b.name).trim(),map_url:String(b.url||b.map_url||''),active:b.active!==false};if(b.show_customer!==undefined)row.show_customer=b.show_customer!==false;if(b.show_staff!==undefined)row.show_staff=b.show_staff!==false;await sb('branches',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(row)});return json(res,200,{ok:true,data:row});
  }
  if(action==='branch_delete'){
   if(!has('branches'))return fail(res,403,'مفيش صلاحية للفروع');const b=await readBody(req);await sb(`branches?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:false,show_customer:false,show_staff:false})});return json(res,200,{ok:true});
  }
  if(action==='delivery_areas'){
   if(!has('delivery'))return fail(res,403,'مفيش صلاحية للتوصيل');
   const bid=manager.branch_id||new URL(req.url,'http://local').searchParams.get('branch_id')||'';
   const q=`delivery_areas?select=*${bid?`&branch_id=eq.${encodeURIComponent(bid)}`:''}&order=sort_order.asc,name.asc`;
   const [rows,brs]=await Promise.all([sb(q),sb('branches?select=id,name').catch(()=>[])]);
   const bn={};brs.forEach(x=>bn[String(x.id)]=x.name);
   return json(res,200,{data:rows.map(r=>({...r,branch_name:bn[String(r.branch_id)]||''}))});
  }
  if(action==='delivery_add'){
   if(!has('delivery'))return fail(res,403,'مفيش صلاحية للتوصيل');
   const b=await readBody(req);
   const ALLb=await allBranchId();const ok=x=>{x=String(x||'');return x&&x!==String(ALLb||'')?x:''};
   const name=String(b.name||'').trim().slice(0,80);
   const fee=Number(b.fee||0),minutes=Number(b.minutes||0);
   // "كل الفروع": the same area is created once in every real branch (skips branches that already have it). Branch-bound managers can't use it.
   if(!manager.branch_id&&String(b.branch_id||'')==='*'){
    if(!name)return fail(res,400,'اكتب اسم المنطقة');
    if(!(fee>=0&&fee<=10000)||!(minutes>=0&&minutes<=600))return fail(res,400,'الرسوم أو الوقت غير صحيح');
    const brs=(await sb('branches?select=id').catch(()=>[])).map(x=>String(x.id)).filter(x=>x&&x!==String(ALLb||''));
    if(!brs.length)return fail(res,400,'مفيش فروع');
    let added=0,skipped=0;
    for(const bid of brs){
     const ex=await sb(`delivery_areas?select=id&branch_id=eq.${encodeURIComponent(bid)}&name=eq.${encodeURIComponent(name)}&limit=1`).catch(()=>[]);
     if(ex[0]){skipped++;continue}
     const lastA=await sb(`delivery_areas?select=sort_order&branch_id=eq.${encodeURIComponent(bid)}&order=sort_order.desc&limit=1`).catch(()=>[]);
     const aid='area-'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
     await sb('delivery_areas',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({id:aid,branch_id:bid,name,fee,minutes,active:true,sort_order:Number(lastA[0]?.sort_order||0)+1})});
     added++;
    }
    return json(res,200,{ok:true,added,skipped});
   }
   const branch=ok(manager.branch_id)||ok(b.branch_id);
   if(!branch)return fail(res,400,'اختار الفرع الأول');
   if(!name)return fail(res,400,'اكتب اسم المنطقة');
   if(!(fee>=0&&fee<=10000)||!(minutes>=0&&minutes<=600))return fail(res,400,'الرسوم أو الوقت غير صحيح');
   const exists=await sb(`delivery_areas?select=id&branch_id=eq.${encodeURIComponent(branch)}&name=eq.${encodeURIComponent(name)}&limit=1`).catch(()=>[]);
   if(exists[0])return fail(res,409,'المنطقة دي موجودة في الفرع ده');
   const last=await sb(`delivery_areas?select=sort_order&branch_id=eq.${encodeURIComponent(branch)}&order=sort_order.desc&limit=1`).catch(()=>[]);
   const id='area-'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
   await sb('delivery_areas',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({id,branch_id:branch,name,fee,minutes,active:true,sort_order:Number(last[0]?.sort_order||0)+1})});
   return json(res,200,{ok:true,id});
  }
  if(action==='delivery_import'){
   if(!has('delivery'))return fail(res,403,'مفيش صلاحية للتوصيل');
   const b=await readBody(req);
   const ALLi=await allBranchId();const okb=x=>{x=String(x||'');return x&&x!==String(ALLi||'')?x:''};
   const branch=okb(manager.branch_id)||okb(b.branch_id);   // ONE branch per import, never "all branches"
   if(!branch)return fail(res,400,'اختار فرع واحد الأول');
   const br=await first(`branches?select=id,name&id=eq.${encodeURIComponent(branch)}`);if(!br)return fail(res,404,'الفرع غير موجود');
   const AI=require('./_areas_import');
   const existing=await sb(`delivery_areas?select=id,name,fee,minutes&branch_id=eq.${encodeURIComponent(branch)}&limit=5000`);
   const P=AI.plan(b.rows,existing);
   if(b.apply!==true)return json(res,200,{ok:true,applied:false,branch:br.name,...P});
   if(P.errors.length)return fail(res,400,'في صفوف فيها أخطاء — صلّحها في الملف وارفعه تاني');
   if(!P.new.length&&!P.update.length)return json(res,200,{ok:true,applied:true,added:0,updated:0,branch:br.name,...P});
   const last=await sb(`delivery_areas?select=sort_order&branch_id=eq.${encodeURIComponent(branch)}&order=sort_order.desc&limit=1`).catch(()=>[]);
   let so=Number(last[0]?.sort_order||0);const stamp=Date.now().toString(36);
   if(P.new.length)await sb('delivery_areas',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(P.new.map((x,i)=>({id:`area-${stamp}-${i}-${Math.random().toString(36).slice(2,5)}`,branch_id:branch,name:x.name,fee:x.fee,minutes:x.minutes,active:true,sort_order:++so})))});
   for(const x of P.update)await sb(`delivery_areas?id=eq.${encodeURIComponent(x.id)}&branch_id=eq.${encodeURIComponent(branch)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({fee:x.fee,minutes:x.minutes})});
   return json(res,200,{ok:true,applied:true,added:P.new.length,updated:P.update.length,branch:br.name,...P});
  }
  if(action==='delivery_toggle'){
   if(!has('delivery'))return fail(res,403,'مفيش صلاحية للتوصيل');const b=await readBody(req);if(scopeB){const own=await sb(`delivery_areas?select=id&branch_id=eq.${encodeURIComponent(scopeB)}&id=eq.${encodeURIComponent(b.id)}&limit=1`);if(!own[0])return fail(res,403,'المنطقة خارج الفرع المختار')}await sb(`delivery_areas?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:b.active!==false})});return json(res,200,{ok:true});
  }
  if(action==='delivery_save'){
   if(!has('delivery'))return fail(res,403,'مفيش صلاحية للتوصيل');const b=await readBody(req);const patch={fee:Number(b.fee||0),minutes:Number(b.minutes||0)};if(scopeB){const own=await sb(`delivery_areas?select=id&branch_id=eq.${encodeURIComponent(scopeB)}&id=eq.${encodeURIComponent(b.id)}&limit=1`);if(!own[0])return fail(res,403,'المنطقة خارج الفرع المختار')}
   {const cur=(await sb(`delivery_areas?select=id,name,branch_id&id=eq.${encodeURIComponent(b.id)}&limit=1`).catch(()=>[]))[0];if(!cur)return fail(res,404,'المنطقة مش موجودة');let nm=cur.name,br=cur.branch_id;
    if(b.name!==undefined){nm=String(b.name).replace(/\s+/g,' ').trim();if(!nm||nm.length>80)return fail(res,400,'اسم المنطقة مطلوب (حد أقصى 80 حرف)');}
    if(b.branch_id!==undefined&&String(b.branch_id||'')!==String(cur.branch_id||'')){if(manager&&manager.branch_id||scopeB)return fail(res,403,'تغيير الفرع للمدير العام بس');const nb=await sb(`branches?select=id&id=eq.${encodeURIComponent(String(b.branch_id||''))}&active=eq.true&limit=1`).catch(()=>[]);if(!nb[0])return fail(res,400,'الفرع مش موجود أو مش فعّال');br=nb[0].id;}
    if(nm!==cur.name||String(br||'')!==String(cur.branch_id||'')){const dup=await sb(`delivery_areas?select=id&branch_id=eq.${encodeURIComponent(String(br||''))}&name=eq.${encodeURIComponent(nm)}&id=neq.${encodeURIComponent(b.id)}&limit=1`).catch(()=>[]);if(dup[0])return fail(res,409,'فيه منطقة بنفس الاسم في الفرع ده');patch.name=nm;patch.branch_id=br;}}
   await sb(`delivery_areas?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});return json(res,200,{ok:true});
  }
  if(action==='offers'){
   if(!has('offers'))return fail(res,403,'مفيش صلاحية للعروض');
   const [rows,stp,fstp]=await Promise.all([sb('offers?select=*&order=sort_order.asc,id.asc'),sb('branch_offer_stops?select=branch_id,offer_id,size_id&limit=20000').catch(()=>[]),sb('branch_offer_flavor_stops?select=branch_id,offer_id,flavor_id&limit=20000').catch(()=>[])]);
   const byFl={};(fstp||[]).forEach(x=>{((byFl[x.offer_id]??={})[x.flavor_id]??=[]).push(String(x.branch_id))});
   const whole={},bySize={};(stp||[]).forEach(x=>{if(x.size_id)((bySize[x.offer_id]??={})[x.size_id]??=[]).push(String(x.branch_id));else(whole[x.offer_id]??=[]).push(String(x.branch_id))});
   return json(res,200,{data:rows.map(o=>({...o,stoppedIn:whole[o.id]||[],sizes:(Array.isArray(o.sizes)?o.sizes:[]).map(z=>({...z,stoppedIn:(bySize[o.id]&&bySize[o.id][z.id])||[]})),flavors:(Array.isArray(o.flavors)?o.flavors:[]).map(z=>({...z,stoppedIn:(byFl[o.id]&&byFl[o.id][z.id])||[]}))}))});
  }
  if(action==='offer_toggle'){
   if(!has('offers'))return fail(res,403,'مفيش صلاحية للعروض');const b=await readBody(req);await sb(`offers?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:b.active!==false})});return json(res,200,{ok:true});
  }
  if(action==='offer_save'){
   if(!has('offers'))return fail(res,403,'مفيش صلاحية للعروض');const b=await readBody(req),o=b.offer||b;if(!o.id)return fail(res,400,'العرض مطلوب');const patch={};if(o.title!==undefined)patch.title=String(o.title);if(o.description!==undefined)patch.description=String(o.description);if(o.price!==undefined)patch.price=Number(o.price||0);if(o.badge!==undefined)patch.badge=String(o.badge);if(o.image!==undefined||o.url!==undefined)patch.image=String(o.image??o.url??'');if(o.active!==undefined)patch.active=o.active!==false;if(!Object.keys(patch).length)return fail(res,400,'مفيش بيانات للحفظ');await sb(`offers?id=eq.${encodeURIComponent(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});return json(res,200,{ok:true});
  }
  if(action==='notify_preview'||action==='notify_send'){
   if(req.method!=='POST')return fail(res,405,'Method not allowed');
   if(!has('customers'))return fail(res,403,'مفيش صلاحية للعملاء');
   const b=await readBody(req),BC=require('./_broadcast'),m=BC.clean(b);
   // مدير مربوط بفرع: الإشعار لعملاء فرعه بس دايمًا. مدير كل الفروع: بيختار «كل العملاء» أو فرع من الشاشة (مش من فلتر الفرع اللي فوق).
   const branchId=manager.branch_id?String(manager.branch_id):((b.audience&&b.audience!=='all')?String(b.audience):'');
   if(branchId&&!(await sb(`branches?select=id&id=eq.${encodeURIComponent(branchId)}&limit=1`).catch(()=>[]))[0])return fail(res,400,'الفرع غير موجود');
   if(action==='notify_preview')return json(res,200,Object.assign({ok:true,branch_id:branchId||null},await BC.preview(branchId)));
   if(m.err)return fail(res,400,m.err);
   if(b.confirm!==true)return fail(res,400,'لازم تأكّد الإرسال');
   if(!await rateLimit(req,res,'cc_notify:'+manager.id,10,10*60*1000))return;
   try{return json(res,200,Object.assign({ok:true,branch_id:branchId||null},await BC.send({title:m.title,body:m.body,branchId})))}
   catch(e){if(e.status&&e.status<600)return fail(res,e.status,e.message);throw e}
  }
  if(action==='audit_list'){
   if(!has('orders')&&!has('reports'))return fail(res,403,'مفيش صلاحية لسجل العمليات');
   // مدير مربوط بفرع (أو مختار فرع في الشاشة) يشوف عمليات فرعه بس؛ مدير كل الفروع يشوف الكل.
   return json(res,200,await require('./_audit').list(await readBody(req),scopeB||''));
  }
  if(action==='staff_monitor'){
   if(!has('staff'))return fail(res,403,'مفيش صلاحية للموظفين');
   // Live state (open shift / break) + stats for the chosen Cairo days: orders accepted, wait before accepting, complaints taken.
   const rg=ccRange(req)||{a:cairoTodayStart().toISOString(),b:new Date(cairoTodayStart().getTime()+864e5).toISOString(),from:cairoDay(new Date()),to:cairoDay(new Date())};
   const stf=await sb(`staff?select=id,name,phone,branch_id,active${scopeB?`&branch_id=eq.${encodeURIComponent(scopeB)}`:''}&order=name.asc`);
   const bn={};(await sb('branches?select=id,name').catch(()=>[])).forEach(b=>bn[b.id]=b.name);
   const ids=stf.map(x=>encodeURIComponent(x.id)); const inList=ids.length?`staff_id=in.(${ids.join(',')})`:'staff_id=in.(00000000-0000-0000-0000-000000000000)';
   const openSh=await sb(`shifts?select=staff_id,started_at,break_started_at,break_seconds,breaks&status=eq.open&${inList}`).catch(()=>[]);
   const rngSh=await sb(`shifts?select=staff_id,started_at,ended_at,break_seconds,break_started_at&started_at=lt.${encodeURIComponent(rg.b)}&or=(ended_at.is.null,ended_at.gte.${encodeURIComponent(rg.a)})&${inList}&limit=2000`).catch(()=>[]);
   const hid=ids.length?`handled_by=in.(${ids.join(',')})`:'handled_by=in.(00000000-0000-0000-0000-000000000000)';
   const ords=await sb(`orders?select=handled_by,created_at,preparing_started_at,is_scheduled&${hid}&preparing_started_at=gte.${encodeURIComponent(rg.a)}&preparing_started_at=lt.${encodeURIComponent(rg.b)}&limit=5000`).catch(()=>[]);
   const cmp=ids.length?await sb(`complaints?select=assigned_to,created_at&assigned_to=in.(${ids.join(',')})&created_at=gte.${encodeURIComponent(rg.a)}&created_at=lt.${encodeURIComponent(rg.b)}&limit=5000`).catch(()=>[]):[];
   let autoMoved=0;try{const am=await sb(`orders?select=id&handled_by=is.null&is_scheduled=eq.false&preparing_started_at=gte.${encodeURIComponent(rg.a)}&preparing_started_at=lt.${encodeURIComponent(rg.b)}${scopeB?`&branch_id=eq.${encodeURIComponent(scopeB)}`:''}&limit=5000`);autoMoved=am.length}catch(e){}
   const now=Date.now(); const by={};
   stf.forEach(x=>{by[x.id]={id:x.id,name:x.name,phone:x.phone,branch_name:bn[x.branch_id]||'',active:x.active!==false,state:'offline',shift_started_at:null,break_started_at:null,break_count_now:0,worked_seconds:0,break_seconds:0,shifts:0,orders:0,wait_sum:0,wait_max:0,complaints:0,daily:{}}});
   const dk=iso=>cairoDay(new Date(iso)),nextDay=d=>new Date(new Date(d+'T00:00:00Z').getTime()+864e5).toISOString().slice(0,10),dd=(r,day)=>r.daily[day]||(r.daily[day]={day,orders:0,wait_sum:0,wait_cnt:0,wait_max:0,worked_seconds:0,break_seconds:0,complaints:0});
   openSh.forEach(s=>{const r=by[s.staff_id];if(!r)return;r.state=s.break_started_at?'break':'working';r.shift_started_at=s.started_at;r.break_started_at=s.break_started_at||null});
   rngSh.forEach(s=>{const r=by[s.staff_id];if(!r)return;const a=Math.max(new Date(s.started_at).getTime(),new Date(rg.a).getTime()),b=Math.min(s.ended_at?new Date(s.ended_at).getTime():now,new Date(rg.b).getTime());const tot=Math.max(0,(b-a)/1000);const br=Math.min(tot,Number(s.break_seconds||0)+(s.break_started_at?Math.max(0,(now-new Date(s.break_started_at).getTime())/1000):0));r.shifts++;r.worked_seconds+=Math.max(0,tot-br);r.break_seconds+=br;if(tot>0&&b>a){let cur=dk(new Date(a).toISOString()),n=0;while(n++<400){const ds=cairoMidnight(cur).getTime(),de=cairoMidnight(nextDay(cur)).getTime();const seg=Math.max(0,Math.min(b,de)-Math.max(a,ds))/1000;if(seg>0){const d=dd(r,cur),k=br/tot;d.break_seconds+=seg*k;d.worked_seconds+=seg*(1-k)}if(de>=b)break;cur=nextDay(cur)}}});
   let wSum=0,wCnt=0,wMax=0;
   ords.forEach(o=>{const r=by[o.handled_by];if(!r)return;r.orders++;const od=dd(r,dk(o.preparing_started_at));od.orders++;if(o.is_scheduled)return;const w=Math.max(0,(new Date(o.preparing_started_at)-new Date(o.created_at))/1000);if(!Number.isFinite(w))return;r.wait_sum+=w;r.wait_cnt=(r.wait_cnt||0)+1;if(w>r.wait_max)r.wait_max=w;od.wait_sum+=w;od.wait_cnt++;if(w>od.wait_max)od.wait_max=w;wSum+=w;wCnt++;if(w>wMax)wMax=w});
   cmp.forEach(c=>{const r=by[c.assigned_to];if(r){r.complaints++;dd(r,dk(c.created_at)).complaints++}});
   const rows=Object.values(by).map(r=>({...r,avg_wait_seconds:r.wait_cnt?Math.round(r.wait_sum/r.wait_cnt):null,wait_max:Math.round(r.wait_max),daily:Object.values(r.daily).sort((x,y)=>x.day<y.day?1:-1).map(d=>({day:d.day,orders:d.orders,complaints:d.complaints,worked_seconds:Math.round(d.worked_seconds),break_seconds:Math.round(d.break_seconds),avg_wait_seconds:d.wait_cnt?Math.round(d.wait_sum/d.wait_cnt):null,wait_max:Math.round(d.wait_max)}))}));
   rows.forEach(r=>{delete r.wait_sum;delete r.wait_cnt;r.worked_seconds=Math.round(r.worked_seconds);r.break_seconds=Math.round(r.break_seconds)});
   const act=rows.filter(r=>r.active);
   return json(res,200,{data:{range:{from:rg.from,to:rg.to},summary:{total:act.length,logged_in:act.filter(r=>r.state!=='offline').length,working:act.filter(r=>r.state==='working').length,on_break:act.filter(r=>r.state==='break').length,offline:act.filter(r=>r.state==='offline').length,orders:rows.reduce((a,r)=>a+r.orders,0),complaints:rows.reduce((a,r)=>a+r.complaints,0),avg_wait_seconds:wCnt?Math.round(wSum/wCnt):null,max_wait_seconds:Math.round(wMax),auto_moved:autoMoved},staff:rows}});
  }
  if(action==='customers'||action==='customer_detail'){
   if(!has('customers'))return fail(res,403,'مفيش صلاحية للعملاء');
   const sp=new URL(req.url,'http://local').searchParams, q=sp.get('q')||'', f=sp.get('filter')||'', wantAll=sp.get('all')==='1';
   const badSt=['cancelled','rejected','awaiting_deposit','awaiting_approval','awaiting_payment'];
   const bsel=scopeB?`&branch_id=eq.${encodeURIComponent(scopeB)}`:'';
   if(action==='customer_detail'){
    const id=sp.get('id')||''; if(!/^[0-9a-f-]{36}$/i.test(id))return fail(res,400,'عميل غير صالح');
    let cd; try{ cd=await sb(`customers?select=id,name,phone,phone2,saved_address,points,order_count,created_at,last_login_at,pass_hash,pass_fail_count&id=eq.${id}&limit=1`); }
    catch(e){ cd=await sb(`customers?select=id,name,phone,phone2,saved_address,points,order_count,created_at&id=eq.${id}&limit=1`); }
    if(!cd.length)return fail(res,404,'العميل مش موجود');
    const orows=await sb(`orders?select=order_number,total,order_status,order_type,created_at,branch_id,discount,delivery_fee&customer_id=eq.${id}${bsel}&order=created_at.desc&limit=30`).catch(()=>[]);
    const br=await sb('branches?select=id,name').catch(()=>[]); const nm=Object.fromEntries(br.map(x=>[String(x.id),x.name]));
    const {pass_hash,...c}=cd[0];
    return json(res,200,{data:{...c,orders_count:c.order_count,has_password:pass_hash===undefined?null:!!pass_hash,orders:orows.map(o=>({...o,branch_name:nm[String(o.branch_id)]||''}))}});
   }
   // Account security columns are optional (added by supabase/2026-10-01_accounts_ratings.sql): without them the list still works.
   let d, ready=true;
   try{ d=await sbAllRows('customers?select=id,name,phone,phone2,saved_address,points,order_count,created_at,pass_hash,pass_set_at,pass_fail_count,pass_last_fail_at,last_login_at,entry_branch_id,source,last_seen_at,visit_count,cod_block_until,cod_block_kind&order=created_at.desc'); }
   catch(e){
     // older column sets: without visit_count (SQL 2026-11-20 not run), then without the entry columns, then the bare list
     const C='id,name,phone,phone2,saved_address,points,order_count,created_at', P=',pass_hash,pass_set_at,pass_fail_count,pass_last_fail_at,last_login_at';
     const tries=[C+P+',entry_branch_id,source,last_seen_at',C+P,C]; let lastErr=e; d=null;
     for(let t=0;t<tries.length&&d===null;t++){ try{ d=await sb('customers?select='+tries[t]+'&order=created_at.desc&limit=5000'); if(t===tries.length-1)ready=false; }catch(e2){ lastErr=e2; } }
     if(d===null)throw lastErr;
   }
   // Per-customer order stats (cancelled orders and unconfirmed deposits are not counted as purchases).
   const [ords,brs]=await Promise.all([
     sbAllRows(`orders?select=customer_id,total,order_status,created_at,branch_id&customer_id=not.is.null&order=id.asc${bsel}`).catch(()=>[]),
     sb('branches?select=id,name').catch(()=>[])]);
   const bname=Object.fromEntries(brs.map(x=>[String(x.id),x.name]));
   const st={};
   for(const o of ords){
     const k=String(o.customer_id), r=(st[k]=st[k]||{n:0,cancelled:0,spent:0,last:null,lastBranch:'',branches:{}});
     if(badSt.includes(o.order_status)){ if(o.order_status==='cancelled')r.cancelled++; continue; }
     r.n++; r.spent+=Number(o.total||0);
     const bn=bname[String(o.branch_id)]||''; if(bn)r.branches[bn]=(r.branches[bn]||0)+1;
     if(!r.last||o.created_at>r.last){ r.last=o.created_at; r.lastBranch=bn; }
   }
   const out=d.map(x=>{const {pass_hash,...r}=x; const s2=st[String(x.id)]||{n:0,cancelled:0,spent:0,last:null,lastBranch:'',branches:{}};
     const fav=Object.entries(s2.branches).sort((p,q2)=>q2[1]-p[1])[0];
     return {...r,orders_count:scopeB?s2.n:Math.max(Number(x.order_count||0),s2.n),orders_done:s2.n,cancelled_count:s2.cancelled,total_spent:Math.round(s2.spent*100)/100,avg_order:s2.n?Math.round(s2.spent/s2.n):0,last_order_at:s2.last,last_branch:s2.lastBranch,main_branch:fav?fav[0]:(bname[String(x.entry_branch_id||'')]||''),entry_branch:bname[String(x.entry_branch_id||'')]||'',registered_at_gate:x.source==='entry',last_seen_at:x.last_seen_at||null,visit_count:Number(x.visit_count||0),has_password:ready?!!pass_hash:null,pass_fail_count:Number(x.pass_fail_count||0)};});
   // A branch-bound manager only sees customers who ordered from his branch.
   // came back to the menu at least 1 hour AFTER his last order (or never ordered) and did not order again
    const cameBack=x=>!!x.last_seen_at&&(!x.last_order_at||(new Date(x.last_seen_at).getTime()-new Date(x.last_order_at).getTime())>3600000);
    let base=scopeB?out.filter(x=>x.orders_done>0||x.cancelled_count>0||(x.entry_branch&&x.entry_branch===(bname[String(scopeB)]||'#'))):out;   // + customers who came in through his branch and did not order yet
   let rows=base;
   if(q)rows=rows.filter(x=>String(x.name||'').includes(q)||String(x.phone||'').includes(q)||String(x.phone2||'').includes(q));
   if(f==='nopass')rows=rows.filter(x=>x.has_password===false);
   else if(f==='haspass')rows=rows.filter(x=>x.has_password===true);
   else if(f==='failed')rows=rows.filter(x=>x.pass_fail_count>=3);
   else if(f==='noorders')rows=rows.filter(x=>x.orders_done===0);
    else if(f==='visited')rows=rows.filter(cameBack).sort((p,q2)=>String(q2.last_seen_at).localeCompare(String(p.last_seen_at)));
   else if(f==='codblocked')rows=rows.filter(x=>x.cod_block_until&&new Date(x.cod_block_until)>new Date());
   else if(f==='repeat')rows=rows.filter(x=>x.orders_done>=3);
   const sort=sp.get('sort')||'';
   if(sort==='spent')rows=rows.slice().sort((a2,b2)=>b2.total_spent-a2.total_spent);
   else if(sort==='orders')rows=rows.slice().sort((a2,b2)=>b2.orders_done-a2.orders_done);
   else if(sort==='last')rows=rows.slice().sort((a2,b2)=>String(b2.last_order_at||'').localeCompare(String(a2.last_order_at||'')));
   const stats={total:base.length,with_password:base.filter(x=>x.has_password===true).length,without_password:base.filter(x=>x.has_password===false).length,failed:base.filter(x=>x.pass_fail_count>=3).length,ordered:base.filter(x=>x.orders_done>0).length,repeat:base.filter(x=>x.orders_done>=3).length,never_ordered:base.filter(x=>x.orders_done===0).length,visited_no_order:base.filter(cameBack).length,total_spent:Math.round(base.reduce((a2,x)=>a2+x.total_spent,0))};
   return json(res,200,{data:rows,shown:rows.length,stats,security_ready:ready});
  }
  if(action==='schedule_slots'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const bid=manager.branch_id||new URL(req.url,'http://local').searchParams.get('branch_id')||'';if(!bid)return fail(res,400,'اختار الفرع');
   const br=await first(`branches?select=id,name,hours,active&id=eq.${encodeURIComponent(bid)}`);if(!br)return fail(res,404,'الفرع غير موجود');
   const os=(await getState({light:true,noMenu:true})).landing?.order_settings||{};const S=SCH.getSettings(os);
   return json(res,200,{enabled:S.enabled,settings:{capacity:S.capacity,step_min:S.step_min},data:S.enabled?await SCH.slotsFor(br,S):[]});
  }
  if(action==='scheduled_orders'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const os0=(await getState({light:true,noMenu:true})).landing?.order_settings||{};await SCH.sweep(os0,scopeB||null);
   let q='orders?select=*,customers(name,phone,phone2),branches(name)&is_scheduled=eq.true&order_status=in.(new,preparing,out_for_delivery)&order=scheduled_for.asc&limit=300';if(scopeB)q+=`&branch_id=eq.${encodeURIComponent(scopeB)}`;
   const d=await sb(q);
   let its=[];if(d.length){its=await orderItemsFor(d)}
   // Each line's details (category + ingredients) come from the live menu / offers, looked up by item id.
   const iids=[...new Set(its.map(i=>i.item_id).filter(Boolean).map(String))];let mItems=[],mOffers=[],mCats=[];
   if(iids.length){const inq=iids.map(encodeURIComponent).join(',');[mItems,mOffers]=await Promise.all([sb(`menu_items?select=id,name,description,category_id&id=in.(${inq})`).catch(()=>[]),sb(`offers?select=id,title,description&id=in.(${inq})`).catch(()=>[])]);}
   const cIds=[...new Set(mItems.map(x=>x.category_id).filter(Boolean).map(String))];
   if(cIds.length)mCats=await sb(`menu_categories?select=id,name&id=in.(${cIds.map(encodeURIComponent).join(',')})`).catch(()=>[]);
   const itemMap=new Map(mItems.map(x=>[String(x.id),x])),offerMap=new Map(mOffers.map(x=>[String(x.id),x])),catMap=new Map(mCats.map(x=>[String(x.id),x.name]));
   const byO={};its.forEach(i=>{const mi=itemMap.get(String(i.item_id)),of=!mi?offerMap.get(String(i.item_id)):null;const nm=i.name_snapshot||(mi&&mi.name)||(of&&of.title)||'';(byO[i.order_id]=byO[i.order_id]||[]).push({name:[nm,i.size_snapshot,i.flavor_snapshot].filter(Boolean).join(' - '),item_name:nm,size:i.size_snapshot||'',flavor:i.flavor_snapshot||'',qty:i.qty,price:Number(i.price_snapshot||0),old_price:Number(i.old_price_snapshot||0)||null,discount_pct:Number(i.discount_pct||0),total:Number(i.total||0),category:mi?(catMap.get(String(mi.category_id))||''):(of?'العروض':''),description:(mi&&mi.description)||(of&&of.description)||'',is_offer:!!of})});
   const RX=await require('./_receipt').extras(sb,d);return json(res,200,{data:d.map(o=>({items:byO[o.id]||[],id:o.id,order_number:o.order_number,customer_name:o.customers?.name||'عميل',customer_phone:o.customers?.phone||'',customer_phone2:o.customers?.phone2||'',cashier_name:RX.staff[String(o.handled_by)]||'',payment_method:RX.pm[String(o.payment_method_id)]||'',payment_online:!!o.payment_screenshot_url||['confirmed','deposit_paid'].includes(String(o.payment_status)),paid_online:['confirmed','deposit_paid'].includes(String(o.payment_status)),pay_label:['confirmed','deposit_paid'].includes(String(o.payment_status))?require('./kashier').payLabel(o.pay_method,o.pay_card_brand,o.pay_last4):'',paid_amount:Number(o.paid_amount||0),cash_due:['confirmed','deposit_paid'].includes(String(o.payment_status))?Math.max(0,Number(o.total||0)-Number(o.paid_amount||0)):null,branch_id:o.branch_id,branch_name:o.branches?.name||'',order_type:o.order_type,address:o.address||'',subtotal:Number(o.subtotal||0),delivery_fee:Number(o.delivery_fee||0),discount:Number(o.discount||0),discount_kind:(o.review_id?'تقييم':('review_id' in o?'نقاط':'')),total:Number(o.total||0),status:o.order_status,notes:o.notes||'',scheduled_for:o.scheduled_for,created_at:o.created_at,preparing_started_at:o.preparing_started_at||null,out_for_delivery_at:o.out_for_delivery_at||null,delivered_at:o.delivered_at||null}))});
  }
  if(action==='order_create_scheduled'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   if(!await rateLimit(req,res,'cc_sched_create',60,10*60*1000))return;
   const b=await readBody(req);
   const phone=String(b.phone||'').replace(/\D/g,''),name=String(b.name||'').trim();
   if(!name||!/^01[0125]\d{8}$/.test(phone))return fail(res,400,'الاسم ورقم الموبايل صحيحين ومطلوبين');
   const bid=scopeB||b.branch_id;if(!bid)return fail(res,400,'اختار الفرع');
   if(manager.branch_id&&b.branch_id&&String(b.branch_id)!==String(manager.branch_id))return fail(res,403,'الفرع ده مش فرعك');
   if(scopeB&&b.branch_id&&String(b.branch_id)!==String(scopeB))return fail(res,403,'الفرع ده غير الفرع المختار');
   const br=await first(`branches?select=id,name,hours,active&id=eq.${encodeURIComponent(bid)}`);if(!br||br.active===false)return fail(res,400,'الفرع غير متاح');
   const orderType=b.order_type==='pickup'?'pickup':'delivery';const address=String(b.address||'').trim();
   if(orderType==='delivery'&&!address)return fail(res,400,'العنوان مطلوب للتوصيل');
   // Total is always computed by the server from the menu (never typed by hand): items + delivery fee of the chosen area.
   let priced;try{priced=await priceItems(b.items,bid)}catch(e){if(e instanceof PriceError)return fail(res,e.status,e.message);throw e}
   let fee=0,areaId=null;
   if(orderType==='delivery'){
    areaId=b.area_id||null;if(!areaId)return fail(res,400,'اختار منطقة التوصيل');
    const ar=await first(`delivery_areas?select=id,fee,active,branch_id&id=eq.${encodeURIComponent(areaId)}`);
    if(!ar||ar.active===false||!await require('./_delivery').sameZone(ar.branch_id,bid))return fail(res,400,'منطقة التوصيل غير متاحة لهذا الفرع');
    fee=Number(ar.fee||0);
   }
   const subtotal=priced.subtotal,total=subtotal+fee;
   const os=(await getState({light:true,noMenu:true})).landing?.order_settings||{};const S=SCH.getSettings(os);
   const v=await SCH.validateSlot(br,S,b.scheduled_for);if(!v.ok)return fail(res,400,v.error);
   let cust=await first(`customers?select=*&phone=eq.${encodeURIComponent(phone)}`);
   if(!cust){cust=(await sb('customers',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({name,phone,saved_address:address||null})}))[0];}
   let saved=null;
   for(let a=0;a<8&&!saved;a++){
    const bd=businessDay(os);
    const ex=await sb(`orders?select=order_number,is_scheduled&or=(business_date.eq.${bd.date},and(business_date.is.null,created_at.gte.${encodeURIComponent(bd.startISO)}))&limit=2000`);
    const row={order_number:nextOrderNumber(ex,true),customer_id:cust.id,branch_id:bid,order_type:orderType,address:orderType==='delivery'?address:null,area_id:areaId,subtotal,delivery_fee:fee,discount:0,total,payment_status:'pending',order_status:'new',notes:String(b.notes||'').slice(0,1000)||null,is_scheduled:true,scheduled_for:v.when.toISOString(),created_via:'callcenter',business_date:bd.date};
    try{saved=(await sb('orders',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)}))[0];}
    catch(e){if((e.status===409||(e.data&&e.data.code==='23505'))&&a<7)continue;throw e;}
   }
   {const baseRows=priced.lines.map(i=>({order_id:saved.id,item_id:i.id||null,name_snapshot:i.name,price_snapshot:i.price,size_snapshot:i.size||null,flavor_snapshot:i.flavor||null,qty:i.qty,total:i.price*i.qty}));
    try{await sb('order_items',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(baseRows.map((r,k)=>({...r,old_price_snapshot:priced.lines[k].old_price||null,discount_pct:Number(priced.lines[k].discount_pct||0)||null})))})}
    catch(e){await sb('order_items',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(baseRows)})}}
   return json(res,200,{ok:true,data:{id:saved.id,order_number:saved.order_number,scheduled_for:saved.scheduled_for,subtotal,delivery_fee:fee,total}});
  }
  if(action==='order_reschedule'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const b=await readBody(req);
   const o=await first(`orders?select=id,branch_id,is_scheduled,order_status&id=eq.${encodeURIComponent(b.id)}`);
   if(!o||!o.is_scheduled)return fail(res,404,'الطلب المجدول غير موجود');
   if(scopeB&&String(o.branch_id)!==String(scopeB))return fail(res,403,'الطلب خارج فرعك');
   if(o.order_status!=='new')return fail(res,400,'الطلب دخل التحضير — مينفعش تعديل الوقت');
   const br=await first(`branches?select=id,hours&id=eq.${encodeURIComponent(o.branch_id)}`);
   const os=(await getState({light:true,noMenu:true})).landing?.order_settings||{};const S=SCH.getSettings(os);
   const v=await SCH.validateSlot(br,S,b.scheduled_for);if(!v.ok)return fail(res,400,v.error);
   await sb(`orders?id=eq.${encodeURIComponent(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({scheduled_for:v.when.toISOString()})});
   return json(res,200,{ok:true});
  }
  if(action==='order_timing_get'){
    if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
    const os=(await getState({light:true,noMenu:true})).landing?.order_settings||{};const S=SCH.getSettings(os);
    return json(res,200,{data:{eta_pickup_min:S.eta_pickup_min,eta_delivery_min:S.eta_delivery_min,prep_min:S.prep_min,out_before_min:S.out_before_min,normal_out_after_min:S.normal_out_after_min,autoclose_min:S.autoclose_min,edit_lock_min:S.edit_lock_min,cancel_normal_min:S.cancel_normal_min,cancel_sched_before_min:S.cancel_sched_before_min,cancel_daily_limit:S.cancel_daily_limit,status_prep_delivery_min:S.status_prep_delivery_min,status_prep_pickup_min:S.status_prep_pickup_min,status_auto_msg_min:S.status_auto_msg_min,status_msg_delivery:S.status_msg_delivery,status_msg_pickup:S.status_msg_pickup,auto_normal:S.auto_normal}});
  }
  if(action==='order_timing_save'){
    if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
    const b=await readBody(req); const num=(v,d)=>{const n=Math.round(Number(v));return Number.isFinite(n)&&n>=0&&n<=600?n:d};
    const row=(await sb('site_settings?select=landing&id=eq.1&limit=1').catch(()=>[]))[0]||{};
    const landing=Object.assign({},row.landing||{}); const os=Object.assign({},landing.order_settings||{}); const cur=SCH.getSettings(os);
    const eta=(v,d)=>{const n=Math.round(Number(v));return Number.isFinite(n)&&n>=1&&n<=600?n:d};
    const sch=Object.assign({},os.scheduling||{},{
      eta_pickup_min:eta(b.eta_pickup_min,cur.eta_pickup_min),eta_delivery_min:eta(b.eta_delivery_min,cur.eta_delivery_min),
      prep_min:num(b.prep_min,cur.prep_min),out_before_min:num(b.out_before_min,cur.out_before_min),
      normal_out_after_min:num(b.normal_out_after_min,cur.normal_out_after_min),autoclose_min:num(b.autoclose_min,cur.autoclose_min),edit_lock_min:num(b.edit_lock_min,cur.edit_lock_min),cancel_normal_min:num(b.cancel_normal_min,cur.cancel_normal_min),cancel_sched_before_min:num(b.cancel_sched_before_min,cur.cancel_sched_before_min),cancel_daily_limit:num(b.cancel_daily_limit,cur.cancel_daily_limit),
      status_prep_delivery_min:eta(b.status_prep_delivery_min,cur.status_prep_delivery_min),status_prep_pickup_min:eta(b.status_prep_pickup_min,cur.status_prep_pickup_min),status_auto_msg_min:eta(b.status_auto_msg_min,cur.status_auto_msg_min),
      status_msg_delivery:String(b.status_msg_delivery==null?cur.status_msg_delivery:b.status_msg_delivery).trim().slice(0,500)||cur.status_msg_delivery,status_msg_pickup:String(b.status_msg_pickup==null?cur.status_msg_pickup:b.status_msg_pickup).trim().slice(0,500)||cur.status_msg_pickup,
      auto_normal:b.auto_normal!==false&&b.auto_normal!=='false'});
    os.scheduling=sch; landing.order_settings=os;
    await sb('site_settings',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,landing})});
    return json(res,200,{ok:true,data:SCH.getSettings(os)});
  }
  if(action==='sounds_get'){
    if(!has('staff'))return fail(res,403,'مفيش صلاحية لإدارة الموظفين');
    const r=(await sb('site_settings?select=staff_page&id=eq.1&limit=1').catch(()=>[]))[0]||{};
    return json(res,200,{sounds:(r.staff_page&&r.staff_page.sounds)||{}});
  }
  if(action==='sounds_set'){
    if(!has('staff'))return fail(res,403,'مفيش صلاحية لإدارة الموظفين');
    const b=await readBody(req); const TONES=['bell','double','triple','siren','chime','alarm','phone','low'], KINDS=['new','scheduled','complaint','reply'];
    const out={}; for(const k of KINDS){ const x=(b.sounds||{})[k]||{}; out[k]={tone:TONES.includes(x.tone)?x.tone:null,volume:Math.max(5,Math.min(100,Math.round(Number(x.volume)||70)))}; if(!out[k].tone)delete out[k].tone; }
    const cur=(await sb('site_settings?select=staff_page&id=eq.1&limit=1').catch(()=>[]))[0]||{};
    const sp=Object.assign({},cur.staff_page||{},{sounds:out});
    await sb('site_settings',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,staff_page:sp})});
    return json(res,200,{ok:true,sounds:out});
  }
  if(action==='orders'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');await SCH.sweep((await getState({light:true,noMenu:true})).landing?.order_settings||{},scopeB||null);const RG=ccRange(req);let q='orders?select=*,customers(name,phone,phone2),branches(name)&order=created_at.desc&limit='+(RG?500:100)+ccRangeBD(RG)+'&order_status=neq.awaiting_payment';if(scopeB)q+=`&branch_id=eq.${encodeURIComponent(scopeB)}`;const d=await sb(q);const areaNm={};try{const _sa=o=>Math.max(0,...[o.created_at,o.paid_at,o.deposit_decided_at].filter(Boolean).map(v=>new Date(v).getTime()).filter(Number.isFinite));d.sort((a,b)=>_sa(b)-_sa(a))}catch(e){}for(let _i=d.length-1;_i>=0;_i--){const _o=d[_i];if(_o.order_status==='cancelled'&&/^Order WAIT-/.test(String(_o.order_number||''))&&_o.payment_status!=='paid_late')d.splice(_i,1)}try{const aids=[...new Set(d.map(o=>o.area_id).filter(Boolean))];if(aids.length){(await sb(`delivery_areas?select=id,name&id=in.(${aids.map(encodeURIComponent).join(',')})`)).forEach(a=>{areaNm[a.id]=a.name})}}catch(e){}let its=[];if(d.length){its=await orderItemsFor(d)}const byO={};its.forEach(i=>{(byO[i.order_id]=byO[i.order_id]||[]).push({line_id:i.id,name:[i.name_snapshot,i.size_snapshot,i.flavor_snapshot].filter(Boolean).join(' - '),qty:i.qty,price:Number(i.price_snapshot||0),old_price:Number(i.old_price_snapshot||0)||null,discount_pct:Number(i.discount_pct||0),item_name:i.name_snapshot||'',size:i.size_snapshot||'',flavor:i.flavor_snapshot||'',total:Number(i.total||0)})});const RX=await require('./_receipt').extras(sb,d);return json(res,200,{data:d.map(o=>({id:o.id,branch_id:o.branch_id||null,order_number:o.order_number,order_type:o.order_type,customer_name:o.customers?.name||'عميل',customer_phone:o.customers?.phone||'',customer_phone2:o.customers?.phone2||'',cashier_name:RX.staff[String(o.handled_by)]||'',payment_method:RX.pm[String(o.payment_method_id)]||'',payment_online:!!o.payment_screenshot_url||['confirmed','deposit_paid'].includes(String(o.payment_status)),paid_online:['confirmed','deposit_paid'].includes(String(o.payment_status)),pay_label:['confirmed','deposit_paid'].includes(String(o.payment_status))?require('./kashier').payLabel(o.pay_method,o.pay_card_brand,o.pay_last4):'',paid_amount:Number(o.paid_amount||0),cash_due:['confirmed','deposit_paid'].includes(String(o.payment_status))?Math.max(0,Number(o.total||0)-Number(o.paid_amount||0)):null,address:o.address||'',area_name:areaNm[o.area_id]||'',payment_status:o.payment_status||'',branch_name:o.branches?.name||'',subtotal:Number(o.subtotal||0),delivery_fee:Number(o.delivery_fee||0),discount:Number(o.discount||0),discount_kind:(o.review_id?'تقييم':('review_id' in o?'نقاط':'')),total:Number(o.total||0),status:o.order_status,notes:o.notes||'',created_at:o.created_at,is_scheduled:!!o.is_scheduled,scheduled_for:o.scheduled_for||null,preparing_started_at:o.preparing_started_at||null,out_for_delivery_at:o.out_for_delivery_at||null,delivered_at:o.delivered_at||null,cancelled_by:o.cancelled_by||null,cancelled_at:o.cancelled_at||null,cancel_reason:o.cancel_reason||null,locked_at:o.locked_at||null,deposit:(o.deposit_status&&o.deposit_status!=='none')?{amount:Number(o.deposit_amount||0),reason:o.deposit_reason||null,status:o.deposit_status,receipt:['awaiting_deposit','awaiting_approval','awaiting_payment'].includes(o.order_status)?(o.payment_screenshot_url||null):null}:null,items:byO[o.id]||[]})),accepting_orders:true});
  }
  // يوم العمل: إنهاء اليوم / بداية يوم عمل — من حساب الكول سنتر المربوط بكل الفروع بس (مش حساب فرع). منفصل عن إنهاء الشيفت.
  if(action==='day_status'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const st=await require('./_dayclose').status();
   return json(res,200,{data:{...st,can_manage:!manager.branch_id}});
  }
  if((action==='day_end'||action==='day_start')&&req.method==='POST'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   if(manager.branch_id)return fail(res,403,'إنهاء اليوم وبداية اليوم من حساب الكول سنتر المربوط بكل الفروع بس');
   const D=require('./_dayclose'), who=String(manager.name||manager.id||'callcenter');
   const r=action==='day_end'?await D.endDay(who):await D.startDay(who);
   if(r.err)return fail(res,r.err[0],r.err[1]);
   return json(res,200,{ok:true,summary:r.summary||null});
  }
  if(action==='requests'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const e=encodeURIComponent, since=await require('./_orderrequest').sinceIso();
   const rows=await require('./_orderrequest').listRows(`created_at=gte.${e(since)}${scopeB?`&branch_id=eq.${e(scopeB)}`:''}`,200);
   const list=Array.isArray(rows)?rows:[]; const bn={};((await sb('branches?select=id,name').catch(()=>[]))||[]).forEach(b=>{bn[String(b.id)]=b.name});
   return json(res,200,{data:list.map(r=>({...r,branch_name:bn[String(r.branch_id)]||''})),new_count:list.filter(r=>r.status==='new').length});
  }
  if(action==='request_update'&&req.method==='POST'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const b=await readBody(req); const status=String(b.status||'');
   if(!['accepted','declined','done'].includes(status))return fail(res,400,'حالة غير مسموحة');
   const r0=await require('./_orderrequest').loadRow(b.id);
   if(!r0)return fail(res,404,'الطلب غير موجود');
   if(scopeB&&String(r0.branch_id)!==String(scopeB))return fail(res,403,'الطلب خارج الفرع المختار');
   const u=await require('./_orderrequest').updateRequest(r0,status,{kind:'callcenter',name:String((manager&&(manager.name||manager.id))||'callcenter')});
   if(u.err)return fail(res,u.err[0],u.err[1]);
   return json(res,200,u);
  }
  if(action==='branch_messages'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const g=await orderInScopeCC(new URL(req.url,'http://local').searchParams.get('order_id'));if(g.err)return fail(res,g.err[0],g.err[1]);
   return json(res,200,{data:await require('./_branchmsg').listOrder(g.o.id)});
  }
  if(action==='branch_message_send'&&req.method==='POST'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   if(!await rateLimit(req,res,'branch_msg',30,60*1000))return;
   const b=await readBody(req);const g=await orderInScopeCC(b.order_id);if(g.err)return fail(res,g.err[0],g.err[1]);
   const r=await require('./_branchmsg').send({orderId:g.o.id,text:b.text,kind:'callcenter',name:manager.name});
   if(r.err)return fail(res,r.err[0],r.err[1]);
   return json(res,200,{ok:true,data:r.row});
  }
  if(action==='deposit_decide'&&req.method==='POST'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');const b=await readBody(req);if(!b.id)return fail(res,400,'رقم الأوردر مطلوب');
   {const g=await orderInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}
   const r=await require('./_deposit').decide({orderId:b.id,approved:!!b.approved,reason:b.reason,by:String(manager.name||manager.id||'callcenter')});
   if(r.err)return fail(res,r.err[0],r.err[1]);return json(res,200,{ok:true,status:r.status});
  }
  if(action==='order_status'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');const b=await readBody(req);if(!CC_ORDER_STATUSES.includes(b.status))return fail(res,400,'حالة غير مسموحة');{const g=await orderInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}{const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}{const w=await require('./_deposit').waitErr(b.id);if(w)return fail(res,w[0],w[1])}await sb(`orders?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({order_status:b.status})});await notifyOrderStatus(b.id,b.status);return json(res,200,{ok:true});
  }
  if(action==='order_cancel'){
   if(!has('orders_cancel'))return fail(res,403,'مفيش صلاحية لإلغاء الطلبات');const b=await readBody(req);{const g=await orderInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}{const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}{const w=await require('./_deposit').waitErr(b.id);if(w)return fail(res,w[0],w[1])}await require('./_cancelby').patchCancelled(`orders?id=eq.${encodeURIComponent(b.id)}`,{order_status:'cancelled',notes:b.reason||''},'callcenter');const pts=await require('./_orderpoints').reverseOrderPoints(b.id,{refundUsed:b.refund_points===true}).catch(e=>{console.error('cancel points',e.message);return {revoked:0,refunded:0}});try{await require('./_reviewrestore').restoreReviewDiscount(b.id)}catch(e){console.error('cancel review',e.message)};await notifyOrderStatus(b.id,'cancelled');return json(res,200,{ok:true,points_revoked:pts.revoked,points_refunded:pts.refunded});
  }
  if(action==='order_edit'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');const b=await readBody(req);if(!b.id)return fail(res,400,'رقم الطلب ناقص');
   {const ob=(await sb(`orders?select=id,branch_id&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];if(!ob)return fail(res,404,'الأوردر غير موجود');if(scopeB&&String(ob.branch_id)!==String(scopeB))return fail(res,403,'الطلب خارج فرعك');}
      {const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}
   const r=await require('./_orderedit').applyOrderEdit(b.id,b,{who:'callcenter'});if(r.err)return fail(res,r.err[0],r.err[1]);
   return json(res,200,{ok:true,subtotal:r.subtotal,total:r.total});
  }
  // مجموعة التوصيل (كفر الشيخ = الخليفه + الجامعه): الفرع الحالي للتوصيل + تحويل كل المناطق + تغيير فرع أوردر قبل الاستلام.
  if(action==='delivery_group'){if(!has('orders')&&!has('delivery'))return fail(res,403,'مفيش صلاحية');return json(res,200,{data:await require('./_delivery').summary()})}
  if(action==='delivery_switch'&&req.method==='POST'){
   if(!has('delivery')&&!has('orders'))return fail(res,403,'مفيش صلاحية للتوصيل');const b=await readBody(req);const DLV=require('./_delivery');const g=await DLV.groupOfBranch(b.branch_id);if(!g)return fail(res,400,'الفرع ده مش في مجموعة توصيل');await DLV.setCurrent(g.name,b.branch_id);return json(res,200,{ok:true,current:String(b.branch_id)});
  }
  if(action==='delivery_areas'){if(!has('orders')&&!has('delivery'))return fail(res,403,'مفيش صلاحية');return json(res,200,{data:await require('./_delivery').areasOf()})}
  if(action==='area_route'&&req.method==='POST'){if(!has('delivery')&&!has('orders'))return fail(res,403,'مفيش صلاحية للتوصيل');const b=await readBody(req);await require('./_delivery').setAreaRoute(b.area_id,b.branch_id);return json(res,200,{ok:true})}
  if(action==='order_branch'&&req.method==='POST'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');const b=await readBody(req);if(!b.id)return fail(res,400,'رقم الطلب ناقص');
   {const g=await orderInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}
   {const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}
   const r=await require('./_delivery').transferOrder(b.id,b.branch_id,manager.name);return json(res,200,{ok:true,data:r});
  }
  if(action==='order_restore'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');const b=await readBody(req);if(!b.id)return fail(res,400,'رقم الطلب ناقص');
   {const ob=(await sb(`orders?select=id,branch_id&id=eq.${encodeURIComponent(b.id)}&limit=1`))[0];if(!ob)return fail(res,404,'الأوردر غير موجود');if(scopeB&&String(ob.branch_id)!==String(scopeB))return fail(res,403,'الطلب خارج فرعك');}
   {const lk=await require('./_dayclose').lockErr(b.id);if(lk)return fail(res,lk[0],lk[1])}
   const rb=id=>encodeURIComponent(id);const base={order_status:'preparing',delivered_at:null,out_for_delivery_at:null};const cur=(await sb(`orders?select=preparing_started_at&id=eq.${rb(b.id)}&limit=1`).catch(()=>[]))[0]||{};base.preparing_started_at=cur.preparing_started_at||new Date().toISOString();const flt=`orders?id=eq.${rb(b.id)}&order_status=in.(delivered,done,out_for_delivery)`;try{await sb(flt,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({...base,restored_at:new Date().toISOString()})})}catch(e){await sb(flt,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({...base,preparing_started_at:new Date().toISOString()})})};return json(res,200,{ok:true});
  }
  if(action==='complaints'){
   if(!has('complaints'))return fail(res,403,'مفيش صلاحية للشكاوى');const RG=ccRange(req);let q='complaints?select=*&order=created_at.desc&limit='+(RG?500:100)+ccRangeQ(RG);if(scopeB)q+=ALLB?`&branch_id=in.(${encodeURIComponent(scopeB)},${encodeURIComponent(ALLB)})`:`&branch_id=eq.${encodeURIComponent(scopeB)}`;const cd=await sb(q);const bn={};(await sb('branches?select=id,name').catch(()=>[])).forEach(b=>bn[b.id]=b.name);const cmpN=await require('./_lib').cmpCounts(cd);return json(res,200,{data:cd.map(c=>({...c,branch_name:bn[c.branch_id]||'',cmp_count:cmpN[String(c.phone||'').replace(/\D/g,'')]||1}))});
  }
  if(action==='complaint_seen'&&req.method==='POST'){if(!has('complaints'))return fail(res,403,'مفيش صلاحية للشكاوى');const b=await readBody(req);{const g=await complaintInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}await require('./_seen')(b.id,b.at);return json(res,200,{ok:true})}
 if(action==='complaint_reply'){
   if(!has('complaints'))return fail(res,403,'مفيش صلاحية للشكاوى');const b=await readBody(req);{const g=await complaintInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}await appendChat(String(b.id||''),{type:'staff',text:String(b.text||''),at:new Date().toISOString()});require('./_cmpnotify').notifyCustomerReply(b.id,b.text,'text');return json(res,200,{ok:true});
  }
  if(action==='complaint_close'){
   if(!has('complaints'))return fail(res,403,'مفيش صلاحية للشكاوى');const b=await readBody(req);{const g=await complaintInScopeCC(b.id);if(g.err)return fail(res,g.err[0],g.err[1])}await sb(`complaints?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'closed',closed_at:new Date().toISOString()})});return json(res,200,{ok:true});
  }
  if(action==='customer_block_phone'&&req.method==='POST'){if(!has('customers'))return fail(res,403,'مفيش صلاحية للعملاء');const b=await readBody(req);const ph=String(b.phone||'').replace(/[\u0660-\u0669]/g,d=>d.charCodeAt(0)-1632).replace(/\D/g,'');if(!/^01[0125]\d{8}$/.test(ph))return fail(res,400,'رقم الموبايل غير صحيح');const days=Number(b.days);if(![-1,0,7,30].includes(days))return fail(res,400,'مدة غير صحيحة');let c=(await sb(`customers?select=id,name,phone&or=(phone.eq.${ph},phone2.eq.${ph})&limit=1`))[0];if(days<0){if(!c)return fail(res,404,'الرقم ده مش موجود في العملاء');await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({cod_block_until:null,cod_block_reason:null,cod_block_by:null,cod_block_at:null,cod_block_kind:null})});return json(res,200,{ok:true,cleared:true,phone:ph})}const kind=['cash','online','both'].includes(b.kind)?b.kind:'';if(!kind)return fail(res,400,'اختار كاش أو أونلاين أو الاتنين');const reason=String(b.reason||'').trim().slice(0,200)||'إيقاف برقم الموبايل';let created=false;if(!c){const r=await sb('customers',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({phone:ph,name:''})});c=Array.isArray(r)?r[0]:r;created=true}if(!c||!c.id)return fail(res,500,'ماقدرتش أسجل الرقم');await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({cod_block_until:days?new Date(Date.now()+days*864e5).toISOString():'2099-12-31T00:00:00Z',cod_block_reason:reason,cod_block_by:manager.name,cod_block_at:new Date().toISOString(),cod_block_kind:kind})});return json(res,200,{ok:true,created,phone:ph,kind,days})}
   if(action==='customer_codblock'){
   if(!has('customers'))return fail(res,403,'مفيش صلاحية للعملاء');
   const post=req.method==='POST', b=post?await readBody(req):{};
   const id=String(post?b.id:new URL(req.url,'http://local').searchParams.get('id')||'');
   if(!/^[0-9a-f-]{36}$/i.test(id))return fail(res,400,'عميل غير صالح');
   const c=(await sb(`customers?select=name,phone,cod_block_until,cod_block_reason,cod_block_by,cod_block_kind&id=eq.${id}&limit=1`))[0];
   if(!c)return fail(res,404,'العميل مش موجود');
   if(!post)return json(res,200,{data:{blocked:!!c.cod_block_until&&new Date(c.cod_block_until)>new Date(),until:c.cod_block_until,reason:c.cod_block_reason,by:c.cod_block_by,kind:c.cod_block_kind||'cash'}});
   const days=Number(b.days), reason=String(b.reason||'').trim().slice(0,200);
   if(![-1,0,7,30].includes(days))return fail(res,400,'مدة غير صحيحة');
   if(days>=0&&!reason)return fail(res,400,'اكتب سبب الإيقاف');
   const patch=days<0?{cod_block_until:null,cod_block_reason:null,cod_block_by:null,cod_block_at:null,cod_block_kind:null}
    :{cod_block_until:days?new Date(Date.now()+days*864e5).toISOString():'2099-12-31T00:00:00Z',cod_block_reason:reason,cod_block_by:manager.name,cod_block_at:new Date().toISOString(),cod_block_kind:['online','both'].includes(b.kind)?b.kind:'cash'};
   await sb(`customers?id=eq.${id}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});
   return json(res,200,{ok:true,name:c.name,phone:c.phone,days,reason,kind:b.kind});
  }
  if(action==='customer_reset_password'||action==='customer_unlock'){
   if(req.method!=='POST')return fail(res,405,'Method not allowed');
   if(!has('customers'))return fail(res,403,'مفيش صلاحية للعملاء');
   const b=await readBody(req);
   const c=await first(`customers?select=id,phone&id=eq.${encodeURIComponent(String(b.id||''))}`);
   if(!c)return fail(res,404,'العميل مش موجود');
   await limitClear('login_miss:'+c.phone); await limitClear('verify_miss:'+c.phone);
   const patch=action==='customer_reset_password'?{pass_hash:null,pass_fail_count:0}:{pass_fail_count:0};
   await sb(`customers?id=eq.${encodeURIComponent(c.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(patch)});
   return json(res,200,{ok:true});
  }
  if(action==='ratings_list'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   const sp=new URL(req.url,'http://local').searchParams;
   const bid=manager.branch_id||sp.get('branch_id')||'';
   const RG=ccRange(req);
   const base='id,order_number,order_type,total,rating,rating_comment,rated_at,branch_id';
   const tail=`&rating=not.is.null&order=rated_at.desc&limit=1000${ccRangeQ(RG,'rated_at')}${bid?'&branch_id=eq.'+encodeURIComponent(bid):''}`;
   let hideReady=true;
   let rows=await sb(`orders?select=${base},rating_hidden,customers(name,phone),branches(name)${tail}`).catch(()=>null);
   if(!rows){hideReady=false;rows=await sb(`orders?select=${base},customers(name,phone),branches(name)${tail}`).catch(()=>null)}
   if(!rows)return json(res,200,{data:{ready:false,count:0,avg:0,dist:{1:0,2:0,3:0,4:0,5:0},rows:[]}});
   const itemsBy={};const ids=rows.map(r=>r.id);
   for(let i=0;i<ids.length;i+=60){
    const part=ids.slice(i,i+60);
    const its=await sb(`order_items?select=order_id,name_snapshot,size_snapshot,flavor_snapshot,qty&order_id=in.(${part.map(encodeURIComponent).join(',')})&limit=5000`).catch(()=>[]);
    for(const it of its)(itemsBy[it.order_id]=itemsBy[it.order_id]||[]).push(`${it.qty||1}× ${it.name_snapshot||''}${it.size_snapshot?' ('+it.size_snapshot+')':''}${it.flavor_snapshot?' — '+it.flavor_snapshot:''}`);
   }
   // the average and the bars count only the ratings that are not hidden (same as what the customer sees)
   const vis=require('./_visible_ratings').visibleRatings(rows);
   const dist={1:0,2:0,3:0,4:0,5:0};let sum=0;vis.forEach(r=>{dist[r.rating]=(dist[r.rating]||0)+1;sum+=Number(r.rating||0)});
   return json(res,200,{data:{ready:true,hide_ready:hideReady,enabled:await require('./_lib').ratingsEnabled(),global:!manager.branch_id,count:vis.length,total:rows.length,hidden:rows.length-vis.length,avg:vis.length?Math.round(sum/vis.length*10)/10:0,dist,
    rows:rows.map(r=>({id:r.id,hidden:!!r.rating_hidden,order_number:r.order_number,order_type:r.order_type,total:r.total,rating:r.rating,comment:r.rating_comment||'',at:r.rated_at,branch:r.branches?.name||'',customer_name:r.customers?.name||'عميل',customer_phone:r.customers?.phone||'',items:(itemsBy[r.id]||[]).join('، ')}))}});
  }
  // ---- التحكم في تقييمات الأوردرات: تعديل / إخفاء-إظهار / حذف (المدير المربوط بفرع = فرعه بس، السيرفر هو اللي بيفرض) ----
  if(['rating_update','rating_hide','rating_delete'].includes(action)){
   if(req.method!=='POST')return fail(res,405,'POST only');
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   const b=await readBody(req);
   const sc=await orderInScopeCC(b.id); if(sc.err)return fail(res,sc.err[0],sc.err[1]);
   const o=(await sb(`orders?select=id,order_number,rating&id=eq.${encodeURIComponent(String(b.id))}&limit=1`).catch(()=>[]))[0];
   if(!o||o.rating==null)return fail(res,404,'مفيش تقييم للأوردر ده');
   const idq=`orders?id=eq.${encodeURIComponent(String(o.id))}`, H={Prefer:'return=minimal'}, lib=require('./_lib');
   try{
    if(action==='rating_update'){
     const stars=Math.round(Number(b.stars)); if(!(stars>=1&&stars<=5))return fail(res,400,'النجوم لازم تكون من 1 لـ 5');
     const comment=String(b.comment||'').trim().slice(0,500);
     await sb(idq,{method:'PATCH',headers:H,body:JSON.stringify({rating:stars,rating_comment:comment||null})});
     lib.resetRatingsCache(); return json(res,200,{ok:true,from:o.rating,to:stars});
    }
    if(action==='rating_hide'){
     const hidden=b.hidden!==false;
     await sb(idq,{method:'PATCH',headers:H,body:JSON.stringify({rating_hidden:hidden})});
     lib.resetRatingsCache(); return json(res,200,{ok:true,hidden,stars:o.rating});
    }
    await sb(idq,{method:'PATCH',headers:H,body:JSON.stringify({rating:null,rating_comment:null,rated_at:null,rating_hidden:false})});   // العميل يقدر يقيّم الأوردر تاني
    lib.resetRatingsCache(); return json(res,200,{ok:true,from:o.rating});
   }catch(e){
    if(/rating_hidden|PGRST204|42703/.test(String(e.message)+JSON.stringify(e.data||'')))return fail(res,500,'شغّل ملف supabase/2026-11-02_ratings_control.sql الأول');
    throw e;
   }
  }
  // ---- نجوم الأصناف الصغيرة (مش مرتبطة بفرع → لمدير كل الفروع بس) ----
  if(action==='item_ratings_list'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   if(manager.branch_id)return fail(res,403,'تقييمات الأصناف لمدير كل الفروع بس');
   let hideReady=true;
   let rows=await sb('item_ratings?select=item_id,customer_id,stars,hidden,created_at&order=created_at.desc&limit=2000').catch(()=>null);
   if(!rows){hideReady=false;rows=await sb('item_ratings?select=item_id,customer_id,stars,created_at&order=created_at.desc&limit=2000').catch(()=>null)}
   if(!rows)return json(res,200,{data:{ready:false,rows:[]}});
   const byIds=async(table,cols,list)=>{const out={};for(let i=0;i<list.length;i+=60){const part=list.slice(i,i+60);const rs=await sb(`${table}?select=${cols}&id=in.(${part.map(encodeURIComponent).join(',')})&limit=200`).catch(()=>[]);rs.forEach(x=>{out[String(x.id)]=x})}return out};
   const its=await byIds('menu_items','id,name',[...new Set(rows.map(r=>String(r.item_id)))]);
   const cus=await byIds('customers','id,name,phone',[...new Set(rows.map(r=>String(r.customer_id)))]);
   return json(res,200,{data:{ready:true,hide_ready:hideReady,rows:rows.map(r=>({item_id:r.item_id,customer_id:r.customer_id,stars:r.stars,hidden:!!r.hidden,at:r.created_at,item_name:(its[String(r.item_id)]||{}).name||String(r.item_id),customer_name:(cus[String(r.customer_id)]||{}).name||'عميل',customer_phone:(cus[String(r.customer_id)]||{}).phone||''}))}});
  }
  if(['item_rating_update','item_rating_hide','item_rating_delete'].includes(action)){
   if(req.method!=='POST')return fail(res,405,'POST only');
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   if(manager.branch_id)return fail(res,403,'تقييمات الأصناف لمدير كل الفروع بس');
   const b=await readBody(req), item=String(b.item_id||''), cust=String(b.customer_id||'');
   if(!item||!cust)return fail(res,400,'بيانات ناقصة');
   const key=`item_ratings?item_id=eq.${encodeURIComponent(item)}&customer_id=eq.${encodeURIComponent(cust)}`, H={Prefer:'return=minimal'};
   const cur=(await sb(`${key}&select=stars&limit=1`).catch(()=>[]))[0]; if(!cur)return fail(res,404,'التقييم غير موجود');
   const item_name=((await sb(`menu_items?select=name&id=eq.${encodeURIComponent(item)}&limit=1`).catch(()=>[]))[0]||{}).name||item;
   const customer_name=((await sb(`customers?select=name&id=eq.${encodeURIComponent(cust)}&limit=1`).catch(()=>[]))[0]||{}).name||'عميل';
   try{
    if(action==='item_rating_update'){
     const stars=Math.round(Number(b.stars)); if(!(stars>=1&&stars<=5))return fail(res,400,'النجوم لازم تكون من 1 لـ 5');
     await sb(key,{method:'PATCH',headers:H,body:JSON.stringify({stars})});
     require('./_lib').resetRatingsCache(); return json(res,200,{ok:true,item_name,customer_name,from:cur.stars,to:stars});
    }
    if(action==='item_rating_hide'){
     const hidden=b.hidden!==false;
     await sb(key,{method:'PATCH',headers:H,body:JSON.stringify({hidden})});
     require('./_lib').resetRatingsCache(); return json(res,200,{ok:true,item_name,customer_name,hidden,stars:cur.stars});
    }
    await sb(key,{method:'DELETE',headers:H});
    require('./_lib').resetRatingsCache(); return json(res,200,{ok:true,item_name,customer_name,from:cur.stars});
   }catch(e){
    if(/hidden|PGRST204|42703/.test(String(e.message)+JSON.stringify(e.data||'')))return fail(res,500,'شغّل ملف supabase/2026-11-02_ratings_control.sql الأول');
    throw e;
   }
  }
  // ---- مفتاح نظام التقييم كله: ظاهر / مخفي (لمدير كل الفروع بس) ----
  if(action==='ratings_switch'){
   if(req.method!=='POST')return fail(res,405,'POST only');
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   if(manager.branch_id)return fail(res,403,'التحكم في نظام التقييم لمدير كل الفروع بس');
   const b=await readBody(req), enabled=b.enabled!==false;
   try{await sb('site_settings',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,ratings_enabled:enabled})})}
   catch(e){return fail(res,500,'شغّل ملف supabase/2026-11-02_ratings_control.sql الأول')}
   require('./_lib').resetRatingsCache(); return json(res,200,{ok:true,enabled});
  }
  if(action==='online_pay_get'){
   return json(res,200,{data:{enabled:await require('./_onlinepay').enabled(),global:!manager.branch_id}});
  }
  if(action==='online_pay_set'){
   if(req.method!=='POST')return fail(res,405,'POST only');
   if(manager.branch_id)return fail(res,403,'التحكم في الدفع الأونلاين لمدير كل الفروع بس');
   const b=await readBody(req), enabled=b.enabled!==false;
   try{await sb('site_settings',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,online_pay_enabled:enabled})})}
   catch(e){return fail(res,500,'ماقدرناش نحفظ الإعداد')}
   require('./_onlinepay').reset(); return json(res,200,{ok:true,enabled});
  }
  if(action==='ratings'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   const bid=manager.branch_id||new URL(req.url,'http://local').searchParams.get('branch_id')||'';
   const VR=require('./_visible_ratings');
   const rAll=await VR.loadWithHidden(h=>sb(`orders?select=id,order_number,rating,rating_comment,rated_at,branch_id${h?',rating_hidden':''},customers(name,phone)&rating=not.is.null${bid?'&branch_id=eq.'+encodeURIComponent(bid):''}&order=rated_at.desc&limit=2000`)).then(x=>x.rows).catch(()=>null);
   if(!rAll)return json(res,200,{data:{ready:false,count:0,avg:0,dist:{1:0,2:0,3:0,4:0,5:0},recent_low:[]}});
   const rows=VR.visibleRatings(rAll), hiddenN=VR.hiddenCount(rAll);   // المخفي مش داخل في المتوسط ولا التوزيع
   const dist={1:0,2:0,3:0,4:0,5:0}; let sum=0; rows.forEach(r=>{dist[r.rating]=(dist[r.rating]||0)+1;sum+=Number(r.rating||0)});
   // قايمة المتابعة بتعرض المخفي كمان بعلامة واضحة، عشان الإخفاء ما يبقاش طريقة لمداراة الشكاوى
   const low=rAll.filter(r=>r.rating<=3).slice(0,30).map(r=>({order_number:r.order_number,rating:r.rating,hidden:VR.isHidden(r),comment:r.rating_comment||'',at:r.rated_at,customer_name:r.customers?.name||'عميل',customer_phone:r.customers?.phone||''}));
   return json(res,200,{data:{ready:true,count:rows.length,hidden:hiddenN,avg:rows.length?Math.round(sum/rows.length*10)/10:0,dist,recent_low:low}});
  }
  if(action==='edit_menu'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const bid=manager.branch_id||new URL(req.url,'http://local').searchParams.get('branch_id')||'';
   return json(res,200,{data:await require('./_orderrequest').editData(bid,new URL(req.url,'http://local').searchParams.get('branches')==='1')});
  }
  if(action==='schedule_menu'){
   if(!has('orders'))return fail(res,403,'مفيش صلاحية للطلبات');
   const bid=manager.branch_id||new URL(req.url,'http://local').searchParams.get('branch_id')||'';
   const [cats,its,szs,fls,ofs,ars]=await Promise.all([
    sb('menu_categories?select=id,name,active,sort_order&active=eq.true&order=sort_order.asc').catch(()=>[]),
    sb('menu_items?select=id,name,price,offer,active,category_id,sort_order&active=eq.true&order=sort_order.asc&limit=1000').catch(()=>[]),
    sb('item_sizes?select=id,item_id,name,extra_price&active=eq.true&limit=3000').catch(()=>[]),
    sb('item_flavors?select=id,item_id,name,extra_price&active=eq.true&limit=3000').catch(()=>[]),
    sb('offers?select=id,title,price&active=eq.true&limit=200').catch(()=>[]),
    bid?require('./_delivery').zoneIds(bid).then(zi=>sb(`delivery_areas?select=id,name,fee&active=eq.true&branch_id=in.(${zi.map(encodeURIComponent).join(',')})&order=name.asc`)).catch(()=>[]):Promise.resolve([])]);
   let stopSet=new Set(); if(bid){ try{ stopSet=new Set((await sb(`branch_item_stops?select=item_id&branch_id=eq.${encodeURIComponent(bid)}`)).map(x=>String(x.item_id))); }catch(e){} }
   const okCat=new Set(cats.map(c=>String(c.id)));
   const today=cairoDay(new Date());
   const live=o=>o&&o.active&&Number(o.newPrice)>0&&!(o.start&&today<String(o.start))&&!(o.end&&today>String(o.end))?Number(o.newPrice):null;
   return json(res,200,{data:{
    items:its.filter(i=>!stopSet.has(String(i.id))).filter(i=>!i.category_id||okCat.has(String(i.category_id))).map(i=>({id:i.id,name:i.name,price:live(i.offer)??Number(i.price||0),category_id:i.category_id,sizes:szs.filter(x=>String(x.item_id)===String(i.id)).map(x=>({id:x.id,name:x.name,price:Number(x.extra_price||0)>0?Number(x.extra_price):null})),flavors:fls.filter(x=>String(x.item_id)===String(i.id)).map(x=>({id:x.id,name:x.name,extra:Number(x.extra_price||0)}))})),
    categories:cats.map(c=>({id:c.id,name:c.name})),
    offers:ofs.filter(o=>Number(o.price||0)>0).map(o=>({id:o.id,name:o.title,price:Number(o.price)})),
    areas:ars.map(a=>({id:a.id,name:a.name,fee:Number(a.fee||0)}))}});
  }
  if(action==='branch_list'){
   const bl=(await sb('branches?select=id,name&active=eq.true&order=name.asc')).filter(b=>String(b.id)!==ALLB);return json(res,200,{data:manager.branch_id?bl.filter(b=>String(b.id)===String(manager.branch_id)):bl});
  }
  if(action==='reports'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');const start=cairoTodayStart();let oq=`orders?select=total,order_status,created_at&created_at=gte.${encodeURIComponent(start.toISOString())}`;if(scopeB)oq+=`&branch_id=eq.${encodeURIComponent(scopeB)}`;const orders=await sb(oq);let cq='complaints?select=id,status,created_at';if(scopeB)cq+=`&branch_id=eq.${encodeURIComponent(scopeB)}`;const comps=await sb(cq);return json(res,200,{data:{orders_today:orders.filter(x=>!['cancelled','rejected'].includes(x.order_status)).length,revenue_today:orders.filter(x=>!['cancelled','rejected'].includes(x.order_status)).reduce((a,x)=>a+Number(x.total||0),0),complaints_open:comps.filter(x=>x.status!=='closed').length,...(await reportExtras(scopeB,new URL(req.url,'http://local').searchParams))}});
  }
  if(action==='dashboard'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   const RG=ccRange(req)||{a:cairoTodayStart().toISOString(),b:new Date(cairoTodayStart().getTime()+864e5).toISOString(),from:cairoDay(new Date()),to:cairoDay(new Date())};
   const bsel=scopeB?`&branch_id=eq.${encodeURIComponent(scopeB)}`:'';
   const [orders,branches,staffList,comps,pms,pts,dItems,exO,exR]=await Promise.all([
     sbAllRows(`orders?select=total,order_status,branch_id,handled_by,created_at,payment_method_id,payment_status,delivery_fee,discount,order_type,is_scheduled,created_via,preparing_started_at,out_for_delivery_at,delivered_at&order=id.asc${ccRangeQ(RG)}${bsel}`),
     sb('branches?select=id,name&order=name.asc').catch(()=>[]),
     sb(`staff?select=id,name,branch_id&order=name.asc${scopeB?`&branch_id=eq.${encodeURIComponent(scopeB)}`:''}`).catch(()=>[]),
     sbAllRows(`complaints?select=id,status,branch_id,created_at&order=id.asc${ccRangeQ(RG)}${bsel}`).catch(()=>[]),
     sb('payment_methods?select=id,type').catch(()=>[]),
     sbAllRows(`points_ledger?select=delta,branch_id,reason&order=id.asc${ccRangeQ(RG)}${bsel}`).catch(()=>[]),
    sbAllRows(`order_items?select=qty,price_snapshot,old_price_snapshot,orders!inner(branch_id,order_status,created_at)&old_price_snapshot=not.is.null&orders.created_at=gte.${encodeURIComponent(RG.a)}&orders.created_at=lt.${encodeURIComponent(RG.b)}${scopeB?`&orders.branch_id=eq.${encodeURIComponent(scopeB)}`:''}&order=id.asc`).catch(()=>[]),
    // optional columns (deposit / cancelled_by SQL files): if they are not there yet the dashboard still works without these numbers
    sbAllRows(`orders?select=branch_id,handled_by,order_status,deposit_status,deposit_amount,cancelled_by&order=id.asc${ccRangeQ(RG)}${bsel}`).catch(()=>[]),
    sbAllRows(`order_requests?select=status,branch_id&order=id.asc${ccRangeQ(RG)}${bsel}`).catch(()=>[])]);
   const bad=x=>['cancelled','rejected','awaiting_deposit','awaiting_approval','awaiting_payment'].includes(x.order_status), ok=x=>!bad(x);
   const extras=(eo,rq)=>({deposit_pending:eo.filter(x=>x.deposit_status==='pending').length,deposit_approved:eo.filter(x=>x.deposit_status==='approved').length,deposit_rejected:eo.filter(x=>x.deposit_status==='rejected').length,deposit_amount:eo.filter(x=>x.deposit_status==='approved').reduce((a,x)=>a+Number(x.deposit_amount||0),0),cancelled_by_customer:eo.filter(x=>x.order_status==='cancelled'&&x.cancelled_by==='customer').length,cancelled_by_staff:eo.filter(x=>x.order_status==='cancelled'&&['staff','callcenter'].includes(x.cancelled_by)).length,cancelled_by_review:eo.filter(x=>x.order_status==='cancelled'&&['receipt_rejected','deposit_rejected'].includes(x.cancelled_by)).length,requests:rq.length,requests_new:rq.filter(x=>x.status==='new').length});
   const typeOf={}; pms.forEach(p=>{typeOf[String(p.id)]=p.type});
   const isOnline=o=>typeOf[String(o.payment_method_id)]==='online'||['pending_review','confirmed','rejected'].includes(o.payment_status);
   const sum=(arr,f)=>arr.reduce((a,x)=>a+Number(f(x)||0),0);
   const menuDisc=bi=>bi.filter(r=>!(r.orders&&['cancelled','rejected','awaiting_deposit','awaiting_approval','awaiting_payment'].includes(r.orders.order_status))).reduce((a,r)=>a+Math.max(0,Number(r.old_price_snapshot||0)-Number(r.price_snapshot||0))*Number(r.qty||1),0);
    const avgMin=(arr,f)=>{const v=arr.map(f).filter(m=>Number.isFinite(m)&&m>=0&&m<24*60);return v.length?Math.round(v.reduce((a,x)=>a+x,0)/v.length):0};
    const calc=(bo,bc,bp,bi=[])=>{const g=bo.filter(ok),on=g.filter(isOnline);return {scheduled:g.filter(x=>x.is_scheduled).length,delivery_orders:g.filter(x=>x.order_type!=='pickup').length,pickup_orders:g.filter(x=>x.order_type==='pickup').length,delivered:g.filter(x=>['delivered','done'].includes(x.order_status)).length,avg_order:g.length?Math.round(sum(g,x=>x.total)/g.length):0,delivery_fees:sum(g,x=>x.delivery_fee),menu_discount:Math.round(menuDisc(bi)*100)/100,other_discount:sum(g,x=>x.discount),avg_receive_min:avgMin(g.filter(x=>x.delivered_at),x=>(new Date(x.delivered_at)-new Date(x.created_at))/60000),avg_accept_min:avgMin(g.filter(x=>x.preparing_started_at),x=>(new Date(x.preparing_started_at)-new Date(x.created_at))/60000),orders:g.length,cancelled:bo.length-g.length,revenue:sum(g,x=>x.total),online_orders:on.length,online_amount:sum(on,x=>x.total),cash_orders:g.length-on.length,cash_amount:sum(g,x=>x.total)-sum(on,x=>x.total),complaints:bc.length,complaints_open:bc.filter(x=>x.status!=='closed').length,points_earned:sum(bp.filter(x=>x.reason!=='cancel_refund'&&(x.delta>0||x.reason==='cancel_revoke')),x=>x.delta),points_redeemed:Math.abs(sum(bp.filter(x=>x.reason==='cancel_refund'||(x.delta<0&&x.reason!=='cancel_revoke')),x=>x.delta))}};
   const byBranch=branches.filter(b=>String(b.id)!==ALLB&&(!scopeB||String(b.id)===String(scopeB))).map(b=>({id:b.id,name:b.name,...calc(orders.filter(o=>String(o.branch_id)===String(b.id)),comps.filter(x=>String(x.branch_id)===String(b.id)),pts.filter(x=>String(x.branch_id)===String(b.id)),dItems.filter(r=>r.orders&&String(r.orders.branch_id)===String(b.id))),...extras(exO.filter(x=>String(x.branch_id)===String(b.id)),exR.filter(x=>String(x.branch_id)===String(b.id)))}));
   const total={...calc(orders,comps,pts,dItems),...extras(exO,exR)};
   const byStaff=staffList.map(s=>{const mine=orders.filter(o=>String(o.handled_by)===String(s.id)), g=mine.filter(ok), acc=g.filter(x=>x.preparing_started_at).map(x=>(new Date(x.preparing_started_at)-new Date(x.created_at))/60000).filter(m=>Number.isFinite(m)&&m>=0&&m<24*60);
     return {id:s.id,name:s.name,branch_id:s.branch_id||null,orders:g.length,delivered:g.filter(x=>['delivered','done'].includes(x.order_status)).length,revenue:sum(g,x=>x.total),cancelled:mine.length-g.length,avg_accept_min:acc.length?Math.round(acc.reduce((a,x)=>a+x,0)/acc.length):0};});
   // Customers who registered (account/password or first entry) but never placed any order. Customers have no branch, so this is chain-wide.
   let unordered=null;
   if(has('customers')){ try{
    const encA=encodeURIComponent;
    const allC=await sb('customers?select=id,name,phone,created_at,last_login_at,order_count&order=created_at.desc&limit=5000');
    const cand=allC.filter(c=>!(Number(c.order_count||0)>0));
    // order_count is only bumped by website orders, so double-check candidates against the orders table (call-center orders count too).
    const hasOrder=new Set();
    for(let i=0;i<cand.length;i+=100){
     const ids=cand.slice(i,i+100).map(c=>encA(c.id)).join(',');
     const r=await sb(`orders?select=customer_id&customer_id=in.(${ids})&limit=5000`).catch(()=>[]);
     for(const o of r)hasOrder.add(String(o.customer_id));
    }
    const never=cand.filter(c=>!hasOrder.has(String(c.id)));
    const ra=new Date(RG.a).getTime(), rb=new Date(RG.b).getTime();
    const inR=never.filter(c=>{const t=c.created_at?new Date(c.created_at).getTime():NaN;return t>=ra&&t<rb});
    unordered={in_range:inR.length,total:never.length,total_customers:allC.length,list:inR.slice(0,50).map(c=>({name:c.name||'',phone:c.phone||'',created_at:c.created_at,last_login_at:c.last_login_at||null}))};
   }catch(e){ unordered=null; } }
   return json(res,200,{data:{unordered,
     range:{from:RG.from,to:RG.to},
     orders_today:total.orders,revenue_today:total.revenue,complaints_open:total.complaints_open,
     total,branches:byBranch,staff:byStaff.sort((a,b)=>b.orders-a.orders)
   }});
  }
  if(action==='items_sold'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   const t0=cairoTodayStart(), rg=ccRange(req)||{a:t0.toISOString(),b:new Date(t0.getTime()+864e5).toISOString(),from:cairoDay(new Date()),to:cairoDay(new Date())};
   const bad=['cancelled','rejected','awaiting_deposit','awaiting_approval','awaiting_payment'];   // same rule as the sales reports: cancelled / rejected / not-yet-approved orders are not sales
   const ob=scopeB?`&orders.branch_id=eq.${encodeURIComponent(scopeB)}`:'';
   let lines=[];
   try{ lines=await sbAllRows(`order_items?select=item_id,name_snapshot,size_snapshot,qty,price_snapshot,orders!inner(created_at,order_status,branch_id)&orders.created_at=gte.${encodeURIComponent(rg.a)}&orders.created_at=lt.${encodeURIComponent(rg.b)}${ob}&order=id.asc`); }
   catch(e){ return fail(res,500,'مقدرتش أجيب الأصناف المباعة'); }
   const acc=new Map();
   for(const r of lines){
     if(r.orders&&bad.includes(r.orders.order_status))continue;
     const qty=Number(r.qty||1), price=Number(r.price_snapshot||0), name=String(r.name_snapshot||'').trim(), size=String(r.size_snapshot||'').trim();
     const key=[r.item_id||'',name,size,price].join('\u0001');
     const a=acc.get(key)||{item_id:r.item_id||'',name,size,unit_price:price,qty:0,amount:0};
     a.qty+=qty; a.amount+=price*qty; acc.set(key,a);
   }
   const rows=[...acc.values()].map(x=>({...x,amount:Math.round(x.amount*100)/100})).sort((x,y)=>y.qty-x.qty||x.name.localeCompare(y.name,'ar')||x.size.localeCompare(y.size,'ar')||x.unit_price-y.unit_price);
   return json(res,200,{data:{from:rg.from,to:rg.to,rows,total_qty:rows.reduce((t,x)=>t+x.qty,0),total_amount:Math.round(rows.reduce((t,x)=>t+x.amount,0)*100)/100}});
  }
  if(action==='points_report'){
   if(!has('reports'))return fail(res,403,'مفيش صلاحية للتقارير');
   const qs=new URL(req.url,'http://local').searchParams;
   const range=qs.get('range')==='month'?'month':'day';
   const todayC=cairoDay(new Date());
   let start,end,label;
   if(range==='month'){
     const m=/^\d{4}-\d{2}$/.test(qs.get('month')||'')?qs.get('month'):todayC.slice(0,7);
     const [y,mo]=m.split('-').map(Number);
     const nxt=mo===12?`${y+1}-01`:`${y}-${String(mo+1).padStart(2,'0')}`;
     start=cairoMidnight(m+'-01'); end=cairoMidnight(nxt+'-01'); label=m;
   } else {
     const d=/^\d{4}-\d{2}-\d{2}$/.test(qs.get('date')||'')?qs.get('date'):todayC;
     start=cairoMidnight(d); end=new Date(start.getTime()+864e5); label=d;
   }
   let branchId=manager.branch_id||qs.get('branch_id')||'';
   let q=`points_ledger?select=delta,reason,branch_id,created_at&limit=20000&created_at=gte.${encodeURIComponent(start.toISOString())}&created_at=lt.${encodeURIComponent(end.toISOString())}`;
   if(branchId)q+=`&branch_id=eq.${encodeURIComponent(branchId)}`;
   let rows;try{rows=await sb(q)}catch(e){return fail(res,500,'تعذر قراءة سجل النقط من قاعدة البيانات: '+(e.message||'خطأ'))}
   const branches=await sb('branches?select=id,name&order=name.asc').catch(()=>[]);
   const sum=(arr,f)=>arr.filter(f).reduce((a,r)=>a+Number(r.delta||0),0);
   const isE=r=>r.reason!=='cancel_refund'&&(r.delta>0||r.reason==='cancel_revoke'), isR=r=>r.reason==='cancel_refund'||(r.delta<0&&r.reason!=='cancel_revoke');
   const earned=sum(rows,isE), redeemed=Math.abs(sum(rows,isR));
   const byBranch=branches.filter(b=>!branchId||String(b.id)===String(branchId)).map(b=>{
     const br=rows.filter(r=>String(r.branch_id)===String(b.id));
     return {id:b.id,name:b.name,earned:sum(br,isE),redeemed:Math.abs(sum(br,isR)),moves:br.length};
   }).filter(b=>b.moves>0||branchId);
   return json(res,200,{data:{range,label,moves:rows.length,start:start.toISOString(),end:end.toISOString(),earned,redeemed,net:earned-redeemed,branches:byBranch}});
  }
  if(action==='reviews'){if(!has('reviews'))return fail(res,403,'مفيش صلاحية للتقييمات');return json(res,200,{data:await sb('google_reviews?select=*&order=created_at.desc&limit=300'+(manager.branch_id?`&branch_id=eq.${encodeURIComponent(manager.branch_id)}`:'')+ccRangeQ(ccRange(req)))})}
  if(action==='review_decide'){
   if(!has('reviews'))return fail(res,403,'مفيش صلاحية للتقييمات');const b=await readBody(req);const approved=!!(b.approved??b.approve);const rows=await sb(`google_reviews?select=*&id=eq.${encodeURIComponent(b.id)}&limit=1`);if(!rows[0])return fail(res,404,'التقييم غير موجود');if(manager.branch_id&&String(rows[0].branch_id||'')!==String(manager.branch_id))return fail(res,403,'التقييم ده مش تابع لفرعك');const out=await sb(`google_reviews?id=eq.${encodeURIComponent(b.id)}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({status:approved?'approved':'rejected',reviewed_by:manager.id,reviewed_at:new Date().toISOString()})});return json(res,200,{data:out[0]})}
  return fail(res,404,'Unknown action');
 }catch(e){require('./_monitor').report(e,req);console.error(e);return fail(res,e.status||500,e.message||'Server error')}
};
async function readBody(req){if(req.__body)return req.__body;const b=await new Promise((resolve,reject)=>{let s='';req.on('data',c=>s+=c);req.on('end',()=>{try{resolve(JSON.parse(s||'{}'))}catch{resolve({})}});req.on('error',reject)});req.__body=b;return b}