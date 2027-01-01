// Site-wide dashboard + reports for the Admin panel (read-only). Covers EVERYTHING: orders, items, discounts,
// customers, points, complaints, ratings, google reviews, payments, staff + shifts, call-center. Filters: dates, hours, branch.
const {sb}=require('./_lib');
const VR=require('./_visible_ratings');   // الفلتر الوحيد للتقييمات المخفية
const safe=async p=>{try{return await sb(p)}catch(e){return null}};
const all=async(p,max=100000)=>{const out=[];for(let o=0;o<max;o+=1000){const r=await sb(`${p}&limit=1000&offset=${o}`);out.push(...r);if(r.length<1000)break}return out};
const cd=d=>new Date(d).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
const hourOf=iso=>(+new Date(iso).toLocaleString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hour12:false}).slice(0,2))%24;
const addDays=(s,n)=>{const d=new Date(s+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
const r2=n=>Math.round((Number(n)||0)*100)/100;
const odDay=o=>o.business_date||cd(o.created_at);
const isDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''));
const enc=encodeURIComponent;
const mins=(a,b)=>(new Date(b)-new Date(a))/60000;
const cairoMid=d=>{const t=new Date(d+'T00:00:00Z');const off=(new Date(t.toLocaleString('en-US',{timeZone:'Africa/Cairo'}))-new Date(t.toLocaleString('en-US',{timeZone:'UTC'})))/6e4;return new Date(t.getTime()-off*6e4)};
const avg=a=>a.length?r2(a.reduce((s,x)=>s+x,0)/a.length):0;
const OCOLS='id,order_number,branch_id,order_type,area_id,subtotal,delivery_fee,discount,total,payment_method_id,payment_status,order_status,created_at,business_date,is_scheduled,rating,rating_comment,rated_at,customer_id,handled_by,created_via,preparing_started_at,out_for_delivery_at,delivered_at';
const OCORE='id,branch_id,order_type,area_id,subtotal,delivery_fee,discount,total,payment_method_id,payment_status,order_status,created_at,customer_id';

async function loadOrders(from,to,branch){
  const a=enc(new Date(addDays(from,-1)+'T00:00:00Z').toISOString()), b=enc(new Date(addDays(to,2)+'T00:00:00Z').toISOString());
  const tail=`&created_at=gte.${a}&created_at=lt.${b}${branch?`&branch_id=eq.${enc(branch)}`:''}&order=created_at.asc`;
  let rows=null;for(const c of [OCOLS+',rating_hidden',OCOLS,OCORE]){try{rows=await all(`orders?select=${c}${tail}`);break}catch(e){}}
  return rows||[];
}
function sum(os){
  const ok=os.filter(o=>o.order_status!=='cancelled'), can=os.length-ok.length;
  const sales=ok.reduce((s,o)=>s+Number(o.total||0),0), rated=ok.filter(o=>Number(o.rating)>0&&!VR.isHidden(o));
  const good=x=>x>=0&&x<600;
  const w=ok.filter(o=>!o.is_scheduled&&o.preparing_started_at).map(o=>mins(o.created_at,o.preparing_started_at)).filter(good);
  const p=ok.filter(o=>o.preparing_started_at&&o.out_for_delivery_at).map(o=>mins(o.preparing_started_at,o.out_for_delivery_at)).filter(good);
  const t=ok.filter(o=>!o.is_scheduled&&o.delivered_at).map(o=>mins(o.created_at,o.delivered_at)).filter(good);
  return {orders:ok.length,all_orders:os.length,sales:r2(sales),avg:ok.length?r2(sales/ok.length):0,cancelled:can,cancel_rate:os.length?r2(can*100/os.length):0,
    delivered:ok.filter(o=>o.order_status==='delivered'||o.order_status==='done').length,
    delivery:ok.filter(o=>o.order_type==='delivery').length,pickup:ok.filter(o=>o.order_type!=='delivery').length,
    scheduled:ok.filter(o=>o.is_scheduled).length,callcenter:ok.filter(o=>/call/i.test(o.created_via||'')).length,
    discount:r2(ok.reduce((s,o)=>s+Number(o.discount||0),0)),fees:r2(ok.reduce((s,o)=>s+Number(o.delivery_fee||0),0)),
    rating:rated.length?r2(rated.reduce((s,o)=>s+Number(o.rating),0)/rated.length):0,rated:rated.length,rated_hidden:ok.filter(o=>Number(o.rating)>0&&VR.isHidden(o)).length,
    wait_min:avg(w),prep_min:avg(p),total_min:avg(t),payment_pending:os.filter(o=>o.payment_status==='pending_review'&&o.order_status!=='cancelled').length};
}
const group=(os,keyFn)=>{const m={};for(const o of os){const k=keyFn(o);(m[k]??=[]).push(o)}return m};
const nameMap=async(t,f='name')=>{const r=await safe(`${t}?select=id,${f}&limit=5000`)||[];const m={};r.forEach(x=>m[String(x.id)]=x[f]);return m};
const tbl=(m,label,names)=>Object.keys(m).map(k=>({[label]:(names&&names[k])||k||'—',...sum(m[k])})).sort((a,b)=>b.sales-a.sales);

async function analyze(q){
  const today=cd(new Date());
  let from=isDay(q.from)?q.from:today, to=isDay(q.to)?q.to:today;
  if(from>to)[from,to]=[to,from];
  if((new Date(to)-new Date(from))/864e5>366)from=addDays(to,-366);
  const branch=String(q.branch||'');
  const hf=q.hfrom===''||q.hfrom==null?null:Math.max(0,Math.min(23,+q.hfrom)), ht=q.hto===''||q.hto==null?null:Math.max(0,Math.min(23,+q.hto));
  const hrs=hf!=null&&ht!=null&&!isNaN(hf)&&!isNaN(ht);
  const inH=iso=>!hrs||(hf<=ht?(hourOf(iso)>=hf&&hourOf(iso)<=ht):(hourOf(iso)>=hf||hourOf(iso)<=ht));
  const span=Math.round((new Date(to)-new Date(from))/864e5)+1, pf=addDays(from,-span), pt=addDays(from,-1);
  const A=cairoMid(from), B=cairoMid(addDays(to,1)), now=Date.now(), A0=A, B0=B;
  const [pool,br,pm,ar,cat,stf,mgrs,mi]=await Promise.all([loadOrders(pf,to,branch),nameMap('branches'),nameMap('payment_methods'),nameMap('delivery_areas'),nameMap('menu_categories'),
    safe('staff?select=id,name,phone,branch_id,active&limit=3000'),safe('callcenter_managers?select=id,name,branch_id,active&limit=500'),safe('menu_items?select=id,category_id&limit=5000')]);
  const hp=pool.filter(o=>inH(o.created_at));
  const os=hp.filter(o=>{const d=odDay(o);return d>=from&&d<=to}), prev=hp.filter(o=>{const d=odDay(o);return d>=pf&&d<=pt});
  const ok=os.filter(o=>o.order_status!=='cancelled'), okIds=new Set(ok.map(o=>String(o.id)));
  const S=sum(os), P=sum(prev);
  // Deposits / who cancelled / customer requests (optional columns: empty when the deposit + cancelled_by SQL files have not been run).
  const exTail=`&created_at=gte.${enc(A0.toISOString())}&created_at=lt.${enc(B0.toISOString())}${branch?`&branch_id=eq.${enc(branch)}`:''}&order=id.asc`;
  const [exO,exR]=await Promise.all([all(`orders?select=id,deposit_status,deposit_amount,cancelled_by,order_status${exTail}`).catch(()=>[]),all(`order_requests?select=status,branch_id${exTail}`).catch(()=>[])]);
  const osIds=new Set(os.map(o=>String(o.id))), exI=exO.filter(x=>osIds.has(String(x.id)));
  const more={deposit_pending:exI.filter(x=>x.deposit_status==='pending').length,deposit_approved:exI.filter(x=>x.deposit_status==='approved').length,deposit_rejected:exI.filter(x=>x.deposit_status==='rejected').length,deposit_amount:r2(exI.filter(x=>x.deposit_status==='approved').reduce((t,x)=>t+Number(x.deposit_amount||0),0)),
    cancelled_by_customer:exI.filter(x=>x.order_status==='cancelled'&&x.cancelled_by==='customer').length,cancelled_by_staff:exI.filter(x=>x.order_status==='cancelled'&&['staff','callcenter'].includes(x.cancelled_by)).length,cancelled_by_review:exI.filter(x=>x.order_status==='cancelled'&&['receipt_rejected','deposit_rejected'].includes(x.cancelled_by)).length,
    requests:exR.length,requests_new:exR.filter(x=>x.status==='new').length};
  // ---- time breakdowns
  const by_day=Object.entries(group(os,odDay)).map(([d,v])=>({day:d,...sum(v)})).sort((a,b)=>a.day<b.day?-1:1);
  const by_hour=Array.from({length:24},(_,h)=>({hour:String(h).padStart(2,'0')+':00',...sum(os.filter(o=>hourOf(o.created_at)===h))})).filter(x=>x.all_orders>0);
  const WD=['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
  const by_weekday=Object.entries(group(os,o=>new Date(odDay(o)+'T12:00:00Z').getUTCDay())).map(([k,v])=>({weekday:WD[k],...sum(v)}));
  const brNames={};Object.keys(br).forEach(k=>brNames[k]=br[k]);
  const by_branch=tbl(group(os,o=>String(o.branch_id||'')),'branch',brNames);
  const by_payment=tbl(group(os,o=>String(o.payment_method_id||'')),'method',{...pm,'':'كاش/غير محدد'});
  const by_type=tbl(group(os,o=>o.order_type==='delivery'?'توصيل':'استلام'),'type');
  const by_source=tbl(group(os,o=>/call/i.test(o.created_via||'')?'كول سنتر':o.is_scheduled?'مجدول':'موقع/تطبيق'),'source');
  const by_area=tbl(group(os.filter(o=>o.order_type==='delivery'),o=>String(o.area_id||'')),'area',ar).slice(0,40);
  // ---- items / categories / sizes / flavors / discounts
  const ia=enc(new Date(addDays(from,-1)+'T00:00:00Z').toISOString()), ib=enc(new Date(addDays(to,2)+'T00:00:00Z').toISOString());
  const bf=branch?`&orders.branch_id=eq.${enc(branch)}`:'';
  const sel=x=>`order_items?select=order_id,item_id,name_snapshot,qty,total,${x}orders!inner(created_at)&orders.created_at=gte.${ia}&orders.created_at=lt.${ib}${bf}&order=id.asc`;
  let oi=[];for(const x of ['price_snapshot,old_price_snapshot,discount_pct,size_snapshot,flavor_snapshot,','price_snapshot,old_price_snapshot,discount_pct,','']){try{oi=await all(sel(x));break}catch(e){}}
  oi=oi.filter(i=>okIds.has(String(i.order_id)));
  const catOf={};(mi||[]).forEach(x=>catOf[String(x.id)]=x.category_id);
  const im={},cm={},sz={},fl={};let menuDisc=0,discLines=0;
  for(const i of oi){
    const k=i.name_snapshot||'—',n=Number(i.qty||0),t=Number(i.total||0);
    const disc=i.old_price_snapshot&&i.price_snapshot?Math.max(0,(Number(i.old_price_snapshot)-Number(i.price_snapshot))*n):0;
    const r=im[k]??={item:k,qty:0,sales:0,discounted_qty:0,menu_discount:0};r.qty+=n;r.sales+=t;if(disc>0){r.discounted_qty+=n;r.menu_discount+=disc;menuDisc+=disc;discLines++}
    const cn=cat[String(catOf[String(i.item_id)])]||'—';const c=cm[cn]??={category:cn,qty:0,sales:0};c.qty+=n;c.sales+=t;
    if(i.size_snapshot){const z=sz[i.size_snapshot]??={size:i.size_snapshot,qty:0,sales:0};z.qty+=n;z.sales+=t}
    if(i.flavor_snapshot){const z=fl[i.flavor_snapshot]??={flavor:i.flavor_snapshot,qty:0,sales:0};z.qty+=n;z.sales+=t}
  }
  const fin=a=>a.map(x=>({...x,sales:r2(x.sales),...(x.menu_discount!=null?{menu_discount:r2(x.menu_discount)}:{})}));
  const items=fin(Object.values(im));
  // ---- customers + points
  const [cust,ledger,comps,reviews,irat]=await Promise.all([
    all('customers?select=id,name,phone,created_at,order_count,points&order=id.asc').catch(()=>[]),
    all(`points_ledger?select=delta,branch_id,reason,created_at&created_at=gte.${enc(A.toISOString())}&created_at=lt.${enc(B.toISOString())}${branch?`&branch_id=eq.${enc(branch)}`:''}&order=id.asc`).catch(()=>[]),
    all(`complaints?select=id,status,branch_id,created_at,closed_at,assigned_to,routed_staff,routed_callcenter&created_at=gte.${enc(A.toISOString())}&created_at=lt.${enc(B.toISOString())}${branch?`&branch_id=eq.${enc(branch)}`:''}&order=id.asc`).catch(()=>all(`complaints?select=id,status,branch_id,created_at,closed_at,assigned_to&created_at=gte.${enc(A.toISOString())}&created_at=lt.${enc(B.toISOString())}&order=id.asc`).catch(()=>[])),
    all(`google_reviews?select=status,used,branch_id,created_at${branch?`&branch_id=eq.${enc(branch)}`:''}&created_at=gte.${enc(A.toISOString())}&created_at=lt.${enc(B.toISOString())}&order=id.asc`).catch(()=>[]),
    VR.loadWithHidden(h=>sb('item_ratings?select=item_id,stars'+(h?',hidden':'')+'&limit=20000')).then(x=>x.rows).catch(()=>null)]);
  const cById={};cust.forEach(c=>cById[String(c.id)]=c);
  const newC=cust.filter(c=>{const d=cd(c.created_at);return d>=from&&d<=to});
  const newIds=new Set(newC.map(c=>String(c.id)));
  const spend={};ok.forEach(o=>{const k=String(o.customer_id||'');if(!k)return;const s=spend[k]??={id:k,orders:0,spent:0};s.orders++;s.spent+=Number(o.total||0)});
  const topCust=Object.values(spend).sort((a,b)=>b.spent-a.spent).slice(0,25).map(s=>({name:(cById[s.id]||{}).name||'—',phone:(cById[s.id]||{}).phone||'',orders:s.orders,spent:r2(s.spent),points:(cById[s.id]||{}).points||0}));
  const earned=ledger.filter(l=>l.delta>0&&l.reason!=='cancel_refund').concat(ledger.filter(l=>l.reason==='cancel_revoke')), used=ledger.filter(l=>l.delta<0&&l.reason!=='cancel_revoke').concat(ledger.filter(l=>l.reason==='cancel_refund'));
  const pByB=Object.entries(group(ledger,l=>String(l.branch_id||''))).map(([k,v])=>({branch:br[k]||'—',earned:v.filter(l=>l.reason!=='cancel_refund'&&(l.delta>0||l.reason==='cancel_revoke')).reduce((s,l)=>s+l.delta,0),redeemed:-v.filter(l=>l.reason==='cancel_refund'||(l.delta<0&&l.reason!=='cancel_revoke')).reduce((s,l)=>s+l.delta,0),movements:v.length}));
  const closed=comps.filter(c=>c.closed_at), resp=closed.map(c=>mins(c.created_at,c.closed_at)/60).filter(x=>x>=0);
  const cg=group(comps,c=>String(br[c.branch_id]||'—'));
  const stars=[1,2,3,4,5].map(n=>({stars:n,count:ok.filter(o=>Number(o.rating)===n&&!VR.isHidden(o)).length}));
  const hiddenOrders=ok.filter(o=>Number(o.rating)>0&&VR.isHidden(o)).length, hiddenItems=VR.hiddenCount(irat||[]);
  const itName={};(await safe('menu_items?select=id,name&limit=5000')||[]).forEach(x=>itName[String(x.id)]=x.name);
  const ig={};VR.visibleRatings(irat||[]).forEach(r=>{const g=ig[r.item_id]??={n:0,s:0};g.n++;g.s+=Number(r.stars||0)});
  const itemStars=Object.entries(ig).filter(([,g])=>g.n>=1).map(([id,g])=>({item:itName[id]||id,ratings:g.n,avg:r2(g.s/g.n)})).sort((a,b)=>b.avg-a.avg||b.ratings-a.ratings);
  const lowRated=ok.filter(o=>Number(o.rating)>0&&Number(o.rating)<=3).slice(0,30).map(o=>({order:o.order_number||'',branch:br[o.branch_id]||'—',stars:o.rating,hidden:VR.isHidden(o),state:VR.isHidden(o)?'مخفي (مش محسوب)':'',comment:o.rating_comment||'',customer:(cById[String(o.customer_id)]||{}).name||'—'}));
  // ---- staff + shifts
  const stfList=(stf||[]).filter(s=>!branch||String(s.branch_id)===branch);
  const sIds=new Set(stfList.map(s=>String(s.id)));
  let shifts=await safe(`shifts?select=id,staff_id,branch_id,started_at,ended_at,break_seconds,status,auto_closed&started_at=lt.${enc(B.toISOString())}&or=(ended_at.is.null,ended_at.gte.${enc(A.toISOString())})&order=started_at.desc&limit=5000`);
  if(shifts===null)shifts=await safe(`shifts?select=id,staff_id,branch_id,started_at,ended_at,break_seconds,status&started_at=lt.${enc(B.toISOString())}&or=(ended_at.is.null,ended_at.gte.${enc(A.toISOString())})&order=started_at.desc&limit=5000`)||[];
  shifts=shifts.filter(s=>sIds.has(String(s.staff_id)));
  const stName={};(stf||[]).forEach(s=>stName[String(s.id)]=s.name);
  const handled=group(ok.filter(o=>o.handled_by),o=>String(o.handled_by));
  const cByStaff=group(comps.filter(c=>c.assigned_to),c=>String(c.assigned_to));
  const openNow=new Set((await safe('shifts?select=staff_id,break_started_at&status=eq.open&limit=2000')||[]).map(s=>String(s.staff_id)));
  const onBreak=new Set((await safe('shifts?select=staff_id,break_started_at&status=eq.open&break_started_at=not.is.null&limit=2000')||[]).map(s=>String(s.staff_id)));
  const staffRows=stfList.map(s=>{
    const id=String(s.id), mine=shifts.filter(x=>String(x.staff_id)===id), ho=handled[id]||[], cc=cByStaff[id]||[];
    let worked=0,brk=0;mine.forEach(x=>{const st=Math.max(new Date(x.started_at),A),en=Math.min(x.ended_at?new Date(x.ended_at):now,B);if(en>st)worked+=(en-st)/1000;if(new Date(x.started_at)>=A)brk+=Number(x.break_seconds||0)});
    const waits=ho.filter(o=>!o.is_scheduled&&o.preparing_started_at).map(o=>mins(o.created_at,o.preparing_started_at)).filter(x=>x>=0&&x<600);
    return {staff:s.name,branch:br[s.branch_id]||'—',now:openNow.has(id)?(onBreak.has(id)?'استراحة':'على شيفت'):'مش على شيفت',active:s.active!==false?'شغال':'موقوف',shifts:mine.length,auto_closed:mine.filter(x=>x.auto_closed).length,
      worked_h:r2(Math.max(0,worked-brk)/3600),break_min:r2(brk/60),orders:ho.length,sales:r2(ho.reduce((a,o)=>a+Number(o.total||0),0)),avg_wait_min:avg(waits),max_wait_min:waits.length?r2(Math.max(...waits)):0,
      complaints:cc.length,complaints_closed:cc.filter(c=>c.closed_at).length,orders_per_hour:worked>0?r2(ho.length/(Math.max(0,worked-brk)/3600||1)):0};
  }).sort((a,b)=>b.orders-a.orders);
  const shiftRows=shifts.slice(0,400).map(x=>({staff:stName[String(x.staff_id)]||'—',branch:br[x.branch_id]||'—',start:new Date(x.started_at).toLocaleString('ar-EG',{timeZone:'Africa/Cairo'}),end:x.ended_at?new Date(x.ended_at).toLocaleString('ar-EG',{timeZone:'Africa/Cairo'}):'مفتوح',hours:r2(((x.ended_at?new Date(x.ended_at):now)-new Date(x.started_at))/3600e3),break_min:r2(Number(x.break_seconds||0)/60),auto:x.auto_closed?'قفل تلقائي':''}));
  // ---- live (not affected by filters, except branch)
  const lb=branch?`&branch_id=eq.${enc(branch)}`:'';
  const [lv,pend,gr,sched,setup]=await Promise.all([
    safe(`orders?select=order_status,is_scheduled&order_status=in.(new,preparing,out_for_delivery)${lb}&limit=3000`)||[],
    safe(`orders?select=id&payment_status=eq.pending_review&order_status=neq.cancelled${lb}&limit=2000`),
    safe(`google_reviews?select=id&status=eq.pending${lb}&limit=2000`),
    safe(`orders?select=id&is_scheduled=eq.true&order_status=in.(new,preparing,out_for_delivery)${lb}&limit=2000`),
    Promise.all(['offers?select=id,active&limit=2000','category_discounts?select=id,active,start_date,end_date&limit=2000','branch_item_stops?select=item_id&limit=5000','order_note_stops?select=id&limit=2000','menu_items?select=id,active&limit=5000','delivery_areas?select=id,active&limit=5000'].map(safe))]);
  const [offers,catd,istops,nstops,itms,areas]=setup;
  const L=lv||[];
  return {from,to,prev_from:pf,prev_to:pt,branch:branch?(br[branch]||branch):'كل الفروع',hours:hrs?`${hf}:00 → ${ht}:59`:'كل اليوم',
    summary:S,prev:P,more,by_day,by_hour,by_weekday,by_branch,by_payment,by_type,by_source,by_area,
    categories:fin(Object.values(cm)).sort((a,b)=>b.sales-a.sales),sizes:fin(Object.values(sz)).sort((a,b)=>b.qty-a.qty),flavors:fin(Object.values(fl)).sort((a,b)=>b.qty-a.qty),
    top_items:[...items].sort((a,b)=>b.qty-a.qty).slice(0,40),bottom_items:items.filter(x=>x.qty>0).sort((a,b)=>a.qty-b.qty).slice(0,20),
    discounts:{menu_discount:r2(menuDisc),discounted_lines:discLines,order_level_discount:S.discount},
    discounted_items:items.filter(x=>x.discounted_qty>0).sort((a,b)=>b.menu_discount-a.menu_discount).slice(0,30),
    customers:{new:newC.length,new_never_ordered:newC.filter(c=>!Number(c.order_count)).length,total:cust.length,never_ordered_total:cust.filter(c=>!Number(c.order_count)).length,
      new_customer_orders:ok.filter(o=>newIds.has(String(o.customer_id))).length,returning_orders:ok.filter(o=>o.customer_id&&!newIds.has(String(o.customer_id))).length,active_in_period:Object.keys(spend).length,points_outstanding:cust.reduce((s,c)=>s+Number(c.points||0),0)},
    top_customers:topCust,
    points:{earned:earned.reduce((s,l)=>s+l.delta,0),redeemed:-used.reduce((s,l)=>s+l.delta,0),by_branch:pByB},
    complaints:{total:comps.length,resolved:closed.length,unresolved:comps.length-closed.length,avg_response_h:avg(resp),to_staff:comps.filter(c=>c.routed_staff).length,to_callcenter:comps.filter(c=>c.routed_callcenter).length,
      by_branch:Object.keys(cg).map(k=>({branch:k,total:cg[k].length,unresolved:cg[k].filter(c=>!c.closed_at).length,avg_response_h:avg(cg[k].filter(c=>c.closed_at).map(c=>mins(c.created_at,c.closed_at)/60))}))},
    ratings:stars,ratings_hidden:{orders:hiddenOrders,items:hiddenItems},low_rated:lowRated,item_stars_top:itemStars.slice(0,15),item_stars_bottom:[...itemStars].reverse().slice(0,10),
    google_reviews:{total:reviews.length,pending:reviews.filter(r=>r.status==='pending').length,approved:reviews.filter(r=>r.status==='approved').length,rejected:reviews.filter(r=>r.status==='rejected').length,used:reviews.filter(r=>r.used).length},
    staff:staffRows,shifts:shiftRows,staff_totals:{staff:stfList.length,on_shift_now:stfList.filter(s=>openNow.has(String(s.id))).length,shifts:shifts.length,worked_h:r2(staffRows.reduce((s,x)=>s+x.worked_h,0)),orders:staffRows.reduce((s,x)=>s+x.orders,0)},
    callcenter_managers:(mgrs||[]).filter(m=>!branch||!m.branch_id||String(m.branch_id)===branch).map(m=>({name:m.name,branch:br[m.branch_id]||'كل الفروع',active:m.active!==false?'شغال':'موقوف'})),
    live:{open_orders:L.length,new:L.filter(o=>o.order_status==='new').length,preparing:L.filter(o=>o.order_status==='preparing').length,out:L.filter(o=>o.order_status==='out_for_delivery').length,
      scheduled_open:(sched||[]).length,pending_payment:(pend||[]).length,pending_google_reviews:(gr||[]).length,
      staff_on_shift:stfList.filter(s=>openNow.has(String(s.id))).length,staff_on_break:stfList.filter(s=>onBreak.has(String(s.id))).length},
    setup:{offers:(offers||[]).filter(o=>o.active!==false).length,category_discounts_live:(catd||[]).filter(x=>x.active!==false&&(!x.start_date||x.start_date<=today)&&(!x.end_date||x.end_date>=today)).length,
      branch_item_stops:(istops||[]).length,note_stops:(nstops||[]).length,items:(itms||[]).filter(i=>i.active!==false).length,areas:(areas||[]).filter(a=>a.active!==false).length}};
}
module.exports={dashboard:analyze,report:analyze};
