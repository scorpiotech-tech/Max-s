// لوحة التحليلات (الإدارة): كل بيانات الموقع في شكل جداول حقايق مختصرة، عشان الصفحة تفلتر وتجمّع بنفسها
// من غير ما تسأل السيرفر كل مرة تدوس فيها على فلتر. للقراءة بس. الفترة + الفترة اللي قبلها (للمقارنة) بيجوا في طلب واحد.
// الجداول: الأوردرات + سطور الأصناف (حجم/نكهة/خصم) + الشكاوى + النقط + تقييمات جوجل + تزويدات العميل + الشيفتات + العملاء الجداد.
// أي جدول/عمود لسه ملوش SQL في قاعدة البيانات بيتخطّى (فاضي) ومفيش حاجة بتتكسر.
const {sb}=require('./_lib');
const VR=require('./_visible_ratings');   // الفلتر الوحيد للتقييمات المخفية
const enc=encodeURIComponent;
const all=async(p,max=100000)=>{const out=[];for(let o=0;o<max;o+=1000){const r=await sb(`${p}&limit=1000&offset=${o}`);out.push(...r);if(r.length<1000)break}return out};
const safe=async p=>{try{return await sb(p)}catch(e){return null}};
const safeAll=async(p,max)=>{try{return await all(p,max)}catch(e){return []}};
const cd=d=>new Date(d).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
const hourOf=iso=>(+new Date(iso).toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}).slice(0,2))%24;
const addDays=(s,n)=>{const d=new Date(s+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const isDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''));
const odDay=o=>o.business_date||cd(o.created_at);
const mins=(a,b)=>(new Date(b)-new Date(a))/60000;
const cairoMid=d=>{const t=new Date(d+'T00:00:00Z');const off=(new Date(t.toLocaleString('en-US',{timeZone:'Africa/Cairo'}))-new Date(t.toLocaleString('en-US',{timeZone:'UTC'})))/6e4;return new Date(t.getTime()-off*6e4)};
const MAX_DAYS=190, MAX_ROWS=60000;

// ترتيب الأعمدة (الصفحة بتقرا بالاسم من cols، فالترتيب مش حرج، بس لازم الأسماء تتطابق مع admin/js/08b-analytics.js)
const COLS=['day','hour','branch','delivery','area','pay','status','total','subtotal','fee','discount','src','seg','cust','rating','wait','prep','tmin','who','staff','num','dep','depAmt','payrev'];
const STATUS={new:0,preparing:1,out_for_delivery:2,delivered:3,done:3,cancelled:4};
const BASE='id,order_number,branch_id,order_type,area_id,subtotal,delivery_fee,discount,total,payment_method_id,order_status,created_at,business_date,is_scheduled,rating,customer_id,handled_by,created_via,preparing_started_at,out_for_delivery_at,delivered_at';
const CORE='id,order_number,branch_id,order_type,area_id,subtotal,delivery_fee,discount,total,payment_method_id,order_status,created_at,customer_id';
const EXTRAS=[',rating_comment,cancelled_by,deposit_status,deposit_amount,payment_status',',cancelled_by,deposit_status,deposit_amount,payment_status',',rating_comment,cancelled_by,payment_status',',cancelled_by',''];

async function loadOrders(from,to){
  const a=enc(new Date(addDays(from,-1)+'T00:00:00Z').toISOString()), b=enc(new Date(addDays(to,2)+'T00:00:00Z').toISOString());
  const tail=`&created_at=gte.${a}&created_at=lt.${b}&order=created_at.asc`;
  for(const ex of EXTRAS.map(e=>',rating_hidden'+e).concat(EXTRAS)){try{return await all(`orders?select=${BASE+ex}${tail}`,MAX_ROWS+2000)}catch(e){}}
  try{return await all(`orders?select=${CORE}${tail}`,MAX_ROWS+2000)}catch(e){}
  return [];
}
const idx=(list,map)=>k=>{if(k==null||k==='')return -1;const s=String(k);if(!(s in map)){map[s]=list.length;list.push(s)}return map[s]};
const DEP={none:0,pending:1,approved:2,rejected:3};
const REQ={new:0,accepted:1,declined:2,done:3};
const REV={pending:0,approved:1,rejected:2};

async function data(q){
  const today=cd(new Date());
  let to=isDay(q.to)?q.to:today, from=isDay(q.from)?q.from:addDays(to,-29);
  if(from>to)[from,to]=[to,from];
  if((new Date(to)-new Date(from))/864e5+1>MAX_DAYS)from=addDays(to,-(MAX_DAYS-1));
  const span=Math.round((new Date(to)-new Date(from))/864e5)+1, pf=addDays(from,-span), pt=addDays(from,-1);
  const A=cairoMid(pf), B=cairoMid(addDays(to,1)), now=Date.now();
  const rng=`&created_at=gte.${enc(A.toISOString())}&created_at=lt.${enc(B.toISOString())}`;
  const [pool,br,pays,areas,cats,mi,staff,custs,mgrs]=await Promise.all([
    loadOrders(pf,to),
    safe('branches?select=id,name&limit=500'),safe('payment_methods?select=id,name&limit=500'),safe('delivery_areas?select=id,name&limit=5000'),safe('menu_categories?select=id,name&limit=500'),
    safe('menu_items?select=id,name,category_id&limit=5000'),safe('staff?select=id,name,branch_id,active,all_branches&limit=3000').then(r=>r||safe('staff?select=id,name,branch_id,active&limit=3000')),
    safeAll('customers?select=id,name,order_count,created_at,points&order=id.asc').then(r=>r.length?r:safeAll('customers?select=id,name,order_count&order=id.asc')),
    safe('callcenter_managers?select=id,name,branch_id,active&limit=500')]);
  const nameOf=l=>{const m={};(l||[]).forEach(x=>m[String(x.id)]=x.name);return m};
  const brN=nameOf(br), pmN=nameOf(pays), arN=nameOf(areas), catN=nameOf(cats), stN=nameOf(staff);
  const cById={};custs.forEach(c=>cById[String(c.id)]=c);
  let truncated=false, orders=pool.filter(o=>{const d=odDay(o);return d>=pf&&d<=to});
  if(orders.length>MAX_ROWS){truncated=true;orders=orders.slice(orders.length-MAX_ROWS)}
  const dims={branches:[],areas:[],pays:[],staff:[],cust:[]}, M={b:{},a:{},p:{},s:{},c:{}};
  const iB=idx(dims.branches,M.b), iA=idx(dims.areas,M.a), iP=idx(dims.pays,M.p), iS=idx(dims.staff,M.s), iC=idx(dims.cust,M.c);
  (br||[]).filter(b=>String(b.name||'').replace(/\s+/g,' ').trim()!=='كل الفروع').sort((x,y)=>String(x.name).localeCompare(String(y.name),'ar')).forEach(b=>iB(b.id));   // كل الفروع تظهر في الفلتر حتى لو من غير أوردرات
  const rowOf={}, rows=[], low=[], hiddenRated=[];
  const good=x=>Number.isFinite(x)&&x>=0&&x<600?Math.round(x):null;
  for(const o of orders){
    const rawR=Number(o.rating)>0?Number(o.rating):0, hid=VR.isHidden(o), ob=hid?0:rawR, cu=cById[String(o.customer_id)], oc=cu?Number(cu.order_count||0):null;
    const sched=!!o.is_scheduled, st=STATUS[o.order_status];
    const who=o.order_status!=='cancelled'?0:(o.cancelled_by==='customer'?1:(['staff','callcenter'].includes(o.cancelled_by)?2:3));
    rowOf[String(o.id)]=rows.length;
    if(rawR>0&&rawR<=3&&odDay(o)>=from)low.push([rows.length,String(o.rating_comment||'').slice(0,300),rawR,hid?1:0]);   // المخفي يفضل في قايمة المتابعة بعلامة، بس مش داخل في الأرقام
    if(hid&&rawR>0)hiddenRated.push(rows.length);
    rows.push([odDay(o),hourOf(o.created_at),iB(o.branch_id),o.order_type==='delivery'?1:0,iA(o.area_id),iP(o.payment_method_id),st==null?5:st,
      Number(o.total||0),Number(o.subtotal||0),Number(o.delivery_fee||0),Number(o.discount||0),
      /call/i.test(o.created_via||'')?1:(sched?2:0),oc==null?-1:(oc<=1?0:(oc<=4?1:2)),iC(o.customer_id),ob,
      sched?null:good(o.preparing_started_at?mins(o.created_at,o.preparing_started_at):NaN),
      good(o.preparing_started_at&&o.out_for_delivery_at?mins(o.preparing_started_at,o.out_for_delivery_at):NaN),
      sched?null:good(o.delivered_at?mins(o.created_at,o.delivered_at):NaN),
      who,iS(o.handled_by),String(o.order_number||''),
      DEP[o.deposit_status]||0,Number(o.deposit_amount||0),(o.payment_status==='pending_review'&&o.order_status!=='cancelled')?1:0]);
  }
  // ---- سطور الأصناف: حجم / نكهة / خصم المنيو
  const ia=enc(new Date(addDays(pf,-1)+'T00:00:00Z').toISOString()), ib=enc(new Date(addDays(to,2)+'T00:00:00Z').toISOString());
  const selOI=x=>`order_items?select=order_id,item_id,name_snapshot,qty,total,${x}orders!inner(created_at)&orders.created_at=gte.${ia}&orders.created_at=lt.${ib}&order=id.asc`;
  let oi=[];for(const x of ['price_snapshot,old_price_snapshot,size_snapshot,flavor_snapshot,','price_snapshot,old_price_snapshot,','']){try{oi=await all(selOI(x),MAX_ROWS*6);break}catch(e){}}
  const catOf={};(mi||[]).forEach(x=>catOf[String(x.id)]=x.category_id);
  const itemNames=[], itemIds=[], itemCat=[], IM={}, catList=[], CM={}, sizes=[], SM={}, flavors=[], FM={};
  const iCat=idx(catList,CM), iSz=idx(sizes,SM), iFl=idx(flavors,FM), items=[];
  for(const i of oi){
    const r=rowOf[String(i.order_id)];if(r==null)continue;
    const nm=i.name_snapshot||'—', n=Number(i.qty||0);
    if(!(nm in IM)){IM[nm]=itemNames.length;itemNames.push(nm);itemIds.push(String(i.item_id||''));itemCat.push(iCat(catOf[String(i.item_id)]))}
    const op=Number(i.old_price_snapshot||0), pr=Number(i.price_snapshot||0), disc=op>0&&pr>0&&op>pr?Math.round((op-pr)*n*100)/100:0;
    items.push([r,IM[nm],n,Number(i.total||0),iSz(i.size_snapshot),iFl(i.flavor_snapshot),disc]);
  }
  // ---- تقييم الأصناف (من كل الوقت): متوسط وعدد لكل صنف ظاهر في الأوردرات
  const ratL=await VR.loadWithHidden(h=>all('item_ratings?select=item_id,stars'+(h?',hidden':'')+'&order=item_id.asc',60000)).catch(()=>({rows:[]})), itemRatingsHidden=VR.hiddenCount(ratL.rows);
  const rat={};VR.visibleRatings(ratL.rows).forEach(r=>{const g=rat[r.item_id]=rat[r.item_id]||[0,0];g[0]+=Number(r.stars||0);g[1]++});
  const itemRating=itemIds.map(id=>{const g=rat[id];return g?[Math.round(g[0]/g[1]*10)/10,g[1]]:null});
  // ---- جداول تانية بتتفلتر بالفرع والتاريخ
  const [comps,ledger,revs,reqs,shifts0]=await Promise.all([
    safeAll(`complaints?select=id,status,branch_id,created_at,closed_at,assigned_to,routed_staff,routed_callcenter&order=id.asc${rng}`).then(r=>r.length?r:safeAll(`complaints?select=id,status,branch_id,created_at,closed_at&order=id.asc${rng}`)),
    safeAll(`points_ledger?select=delta,branch_id,reason,created_at&order=id.asc${rng}`),
    safeAll(`google_reviews?select=status,used,branch_id,created_at&order=id.asc${rng}`),
    safeAll(`order_requests?select=status,branch_id,created_at,handled_at&order=id.asc${rng}`),
    safeAll(`shifts?select=id,staff_id,branch_id,started_at,ended_at,break_seconds,status,auto_closed&started_at=lt.${enc(B.toISOString())}&or=(ended_at.is.null,ended_at.gte.${enc(A.toISOString())})&order=started_at.desc`,6000)
      .then(r=>r.length?r:safeAll(`shifts?select=id,staff_id,branch_id,started_at,ended_at,break_seconds,status&started_at=lt.${enc(B.toISOString())}&or=(ended_at.is.null,ended_at.gte.${enc(A.toISOString())})&order=started_at.desc`,6000))]);
  const stBranch={};(staff||[]).forEach(s=>{stBranch[String(s.id)]=s.branch_id});
  const tCompl=comps.map(c=>[cd(c.created_at),hourOf(c.created_at),iB(c.branch_id),c.closed_at?1:0,c.closed_at?Math.round(mins(c.created_at,c.closed_at)/6)/10:null,c.routed_callcenter?2:(c.routed_staff?1:0),iS(c.assigned_to)]);
  const tPoints=ledger.map(l=>[cd(l.created_at),hourOf(l.created_at),iB(l.branch_id),Number(l.delta||0),l.reason==='cancel_revoke'?2:(l.reason==='cancel_refund'?3:(Number(l.delta)>0?0:1))]);
  const tRev=revs.map(r=>[cd(r.created_at),hourOf(r.created_at),iB(r.branch_id),REV[r.status]??0,r.used?1:0]);
  const tReq=reqs.map(r=>[cd(r.created_at),hourOf(r.created_at),iB(r.branch_id),REQ[r.status]??0,r.handled_at?Math.round(mins(r.created_at,r.handled_at)):null]);
  const tShift=shifts0.map(s=>{
    const st=new Date(s.started_at).getTime(), en=s.ended_at?new Date(s.ended_at).getTime():now, brk=Number(s.break_seconds||0);
    return [cd(s.started_at),hourOf(s.started_at),iB(s.branch_id||stBranch[String(s.staff_id)]),iS(s.staff_id),Math.round(Math.max(0,(en-st)/1000-brk)/36)/100,Math.round(brk/6)/10,s.auto_closed?1:0,s.ended_at?0:1];
  });
  const tNewC=custs.filter(c=>c.created_at&&cd(c.created_at)>=pf&&cd(c.created_at)<=to).map(c=>[cd(c.created_at),Number(c.order_count||0)>0?1:0]);
  const openNow=new Set(shifts0.filter(s=>!s.ended_at).map(s=>String(s.staff_id)));
  const team=(staff||[]).map(s=>({name:s.name,branch:s.all_branches===true?'كل الفروع':(brN[String(s.branch_id)]||'—'),active:s.active!==false,on:openNow.has(String(s.id))}));
  const meta={customersTotal:custs.length,neverOrdered:custs.filter(c=>!Number(c.order_count)).length,pointsOutstanding:custs.reduce((a,c)=>a+Number(c.points||0),0),
    callcenter:(mgrs||[]).map(m=>({name:m.name,branch:brN[String(m.branch_id)]||'كل الفروع',active:m.active!==false}))};
  return {from,to,prev_from:pf,prev_to:pt,today,truncated,cols:COLS,rows,items,lowRated:low,hiddenRated,itemRatingsHidden,
    tables:{complaints:{cols:['day','hour','branch','resolved','respH','routed','staff'],rows:tCompl},points:{cols:['day','hour','branch','delta','kind'],rows:tPoints},
      reviews:{cols:['day','hour','branch','status','used'],rows:tRev},requests:{cols:['day','hour','branch','status','handledMin'],rows:tReq},
      shifts:{cols:['day','hour','branch','staff','workedH','breakMin','auto','open'],rows:tShift},newCust:{cols:['day','ordered'],rows:tNewC}},
    team,meta,
    dims:{branches:dims.branches.map(k=>brN[k]||'—'),areas:dims.areas.map(k=>arN[k]||'—'),pays:dims.pays.map(k=>pmN[k]||'—'),staff:dims.staff.map(k=>stN[k]||'—'),
      cust:dims.cust.map(k=>(cById[k]||{}).name||'—'),items:itemNames,itemCat,itemRating,cats:catList.map(k=>catN[k]||'—'),sizes,flavors,branchIds:dims.branches}};
}
module.exports={data,COLS};
