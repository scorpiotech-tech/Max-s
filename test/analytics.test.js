// لوحة التحليلات: منطق الفلترة المتقاطعة والأرقام (analytics-core) + شكل بيانات السيرفر (_analytics)
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const A=require('../public/shared/analytics-core.js');
const lib=require('../api/_lib');

const COLS=require('../api/_analytics').COLS;
const row=o=>COLS.map(c=>o[c]===undefined?(c==='area'||c==='pay'||c==='staff'||c==='cust'?-1:(c==='rating'||c==='who'||c==='src'||c==='delivery'||c==='seg'?0:null)):o[c]);
const base={hour:13,branch:0,delivery:1,area:0,pay:0,status:3,total:100,subtotal:90,fee:10,discount:0,src:0,seg:1,cust:0,rating:0,wait:5,prep:10,tmin:40,who:0,staff:0,num:'MX-1'};
function payload(){
  const rows=[
    {...base,day:'2026-10-05'},                                                     // 0 Mon-ish, delivered, cur
    {...base,day:'2026-10-05',branch:1,total:200,delivery:0,tmin:90,cust:1,seg:2,discount:20},   // 1 branch 2, pickup, late, discounted
    {...base,day:'2026-10-06',status:4,who:1,total:50,hour:2},                       // 2 cancelled by customer (night)
    {...base,day:'2026-10-06',total:300,cust:0,staff:1},                              // 3
    {...base,day:'2026-09-30',total:400},                                             // 4 PREVIOUS period
  ].map(row);
  return {from:'2026-10-05',to:'2026-10-11',prev_from:'2026-09-28',prev_to:'2026-10-04',today:'2026-10-11',truncated:false,cols:COLS,rows,
    items:[[0,0,2,100],[1,1,1,200],[3,0,3,300],[3,1,1,0],[4,0,4,400]],
    dims:{branches:['فرع 1','فرع 2'],areas:['المعادي'],pays:['كاش'],staff:['سارة','أحمد'],cust:['علي','منى'],items:['برجر','بيتزا'],itemCat:[0,1],cats:['ساندوتشات','بيتزا']}};
}
const M=()=>A.build(payload());

test('1) current vs previous period split, cancelled orders are not sales',()=>{
  const m=M(); const cur=A.select(m,{},'cur'), prev=A.select(m,{},'prev');
  assert.equal(cur.length,4); assert.equal(prev.length,1);
  const S=A.sum(cur,70); assert.equal(S.orders,3); assert.equal(S.cancelled,1); assert.equal(S.sales,600); assert.equal(S.avg,200); assert.equal(S.cancelRate,25);
  assert.equal(S.customers,2); assert.equal(S.discount,20); assert.equal(S.late,1);   // only the 90-minute order is later than 70
  assert.equal(A.sum(prev,70).sales,400); assert.equal(A.pct(600,400),50);
});
test('2) slicers filter every number; a slicer ignores its OWN selection for its counts',()=>{
  const m=M(); const F={}; A.toggle(F,'branch',1);
  assert.equal(A.select(m,F,'cur').length,1); assert.equal(A.sum(A.select(m,F,'cur'),70).sales,200);
  const br=A.dimBreakdown(m,F,'branch');                       // still shows branch 1 AND 2 so the user can add the other one
  assert.deepEqual(br.map(x=>x.name).sort(),['فرع 1','فرع 2']);
  A.toggle(F,'branch',1); assert.equal(A.activeFilters(F),0,'toggling twice clears it');
  A.toggle(F,'type',0); A.toggle(F,'wd',new Date('2026-10-05T12:00:00Z').getUTCDay());
  assert.equal(A.select(m,F,'cur').length,1);
});
test('3) item / category filter keeps the orders that contain it; item chart ignores its own filter',()=>{
  const m=M(); const F={item:[1]};
  assert.deepEqual(A.select(m,F,'cur').map(o=>o.i),[1,3]);
  const st=A.itemStats(m,F); const names=st.items.map(x=>x.name).sort(); assert.deepEqual(names,['برجر','بيتزا']);  // برجر still listed (from order 3)
  assert.equal(st.items.find(x=>x.name==='برجر').qty,5);   // 2 (order 0) + 3 (order 3): the item chart ignores its OWN filter; cancelled / previous-period lines are excluded
  assert.deepEqual(A.select(m,{cat:[1]},'cur').map(o=>o.i),[1,3]);
});
test('4) daily series lines up the previous period day by day; heat map counts only real orders',()=>{
  const m=M(); const d=A.daily(m,{});
  assert.equal(d.days.length,7); assert.equal(d.days[0],'2026-10-05'); assert.equal(d.sales[0],300); assert.equal(d.sales[1],300);
  assert.equal(d.prevSales[2],400,'2026-09-30 is the 3rd day of the previous window (09-28 + 2)');
  const H=A.heat(m,{}); let total=0; H.cells.forEach(r=>r.forEach(v=>total+=v)); assert.equal(total,3); assert.ok(H.max>=1);
});
test('5) staff, customers, biggest orders and notes',()=>{
  const m=M(), cur=A.select(m,{},'cur');
  assert.equal(A.staffRows(m,cur)[0].name,'سارة'); assert.equal(A.staffRows(m,cur)[0].orders,2);
  assert.equal(A.topCustomers(m,cur,5)[0].name,'علي'); assert.equal(A.biggest(m,cur,1)[0].total,300);
  const ins=A.insights(m,{}); assert.ok(ins.length>=3); assert.ok(ins.some(x=>/المبيعات/.test(x.s))); assert.ok(ins.some(x=>x.t==='warn'),'25% cancel rate is flagged');
  assert.equal(A.insights(m,{branch:[5]})[0].s,'مفيش أوردرات في الفترة والفلاتر دي.');
});

// ---- server payload shape (fake DB)
test('6) analytics_data builds the compact fact table with the same column order the page reads',async()=>{
  const DB={
    orders:[{id:'o1',order_number:'MX-7',branch_id:'b1',order_type:'delivery',area_id:'a1',subtotal:90,delivery_fee:10,discount:0,total:100,payment_method_id:'p1',order_status:'delivered',created_at:'2026-10-10T10:00:00.000Z',business_date:'2026-10-10',is_scheduled:false,rating:5,customer_id:'c1',handled_by:'s1',created_via:'web',preparing_started_at:'2026-10-10T10:05:00.000Z',out_for_delivery_at:'2026-10-10T10:15:00.000Z',delivered_at:'2026-10-10T10:40:00.000Z',cancelled_by:null},
            {id:'o2',order_number:'MX-8',branch_id:'b1',order_type:'pickup',area_id:null,subtotal:50,delivery_fee:0,discount:5,total:45,payment_method_id:null,order_status:'cancelled',created_at:'2026-10-10T20:00:00.000Z',business_date:'2026-10-10',is_scheduled:false,customer_id:'c1',created_via:'callcenter',cancelled_by:'customer'}],
    branches:[{id:'b1',name:'فرع 1'}],payment_methods:[{id:'p1',name:'فودافون'}],delivery_areas:[{id:'a1',name:'المعادي'}],menu_categories:[{id:'k1',name:'ساندوتشات'}],
    menu_items:[{id:'m1',name:'برجر',category_id:'k1'}],staff:[{id:'s1',name:'سارة'}],customers:[{id:'c1',name:'علي',order_count:6}],
    order_items:[{order_id:'o1',item_id:'m1',name_snapshot:'برجر',qty:2,total:100},{order_id:'ghost',item_id:'m1',name_snapshot:'برجر',qty:9,total:9}]};
  lib.sb=async q=>{const t=String(q).split('?')[0];return JSON.parse(JSON.stringify(DB[t]||[]))};
  delete require.cache[require.resolve('../api/_analytics')];
  const P=await require('../api/_analytics').data({from:'2026-10-05',to:'2026-10-11'});
  assert.equal(P.rows.length,2); assert.equal(P.items.length,1,'items of unknown orders are dropped');
  const m=A.build(P); const o=m.orders[0];
  assert.equal(o.status,3); assert.equal(o.total,100); assert.equal(o.delivery,1); assert.equal(o.wait,5); assert.equal(o.prep,10); assert.equal(o.tmin,40); assert.equal(o.rating,5); assert.equal(o.seg,2);
  assert.equal(m.dims.branches[o.branch],'فرع 1'); assert.equal(m.dims.areas[o.area],'المعادي'); assert.equal(m.dims.staff[o.staff],'سارة'); assert.equal(m.dims.cust[o.cust],'علي');
  const c=m.orders[1]; assert.equal(c.status,4); assert.equal(c.who,1); assert.equal(c.src,1); assert.equal(c.pay,-1);
  assert.equal(m.dims.items[0],'برجر'); assert.equal(m.dims.cats[m.dims.itemCat[0]],'ساندوتشات');
  const long=await require('../api/_analytics').data({from:'2020-01-01',to:'2026-10-11'}); assert.ok(A.build(long).span<=190,'range is capped');
});
test('7) the page is wired: tab button, panel, scripts, route, and the column list matches',()=>{
  const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
  const html=R('public/admin/index.html');
  assert.match(html,/data-tab="analytics"/); assert.match(html,/id="panel-analytics"/); assert.match(html,/analytics-core\.js/); assert.match(html,/08b-analytics\.js/); assert.match(html,/analytics\.css/);
  assert.match(R('api/site.js'),/analytics_data/); assert.match(R('public/admin/js/09-boot.js'),/runAnalytics/);
  assert.deepEqual(COLS.slice(0,3),['day','hour','branch']);
});

// ---- the other fact tables (complaints / points / reviews / requests / deposits / shifts / ratings / menu detail)
function payload2(){
  const p=payload();
  p.rows[0][COLS.indexOf('dep')]=2; p.rows[0][COLS.indexOf('depAmt')]=50;      // approved deposit (cur)
  p.rows[1][COLS.indexOf('dep')]=1; p.rows[1][COLS.indexOf('depAmt')]=80; p.rows[1][COLS.indexOf('payrev')]=1;   // pending deposit + receipt waiting review
  p.rows[3][COLS.indexOf('rating')]=2;                                           // low rating on order 3
  p.rows[0][COLS.indexOf('rating')]=5;
  p.items=[[0,0,2,100,0,-1,10],[1,1,1,200,-1,0,0],[3,0,3,300,1,-1,0],[3,1,1,0,-1,-1,0],[4,0,4,400,0,-1,0]];
  p.dims.sizes=['صغير','كبير']; p.dims.flavors=['حار']; p.dims.itemRating=[[4.5,10],null];
  p.lowRated=[[3,'الأكل اتأخر']];
  p.team=[{name:'سارة',branch:'فرع 1',active:true,on:true}]; p.meta={customersTotal:50,neverOrdered:5,pointsOutstanding:900,callcenter:[]};
  const T=(cols,rows)=>({cols,rows});
  p.tables={
    complaints:T(['day','hour','branch','resolved','respH','routed','staff'],[['2026-10-06',12,0,1,2,1,0],['2026-10-07',12,1,0,null,2,-1],['2026-10-07',9,0,0,null,0,-1],['2026-09-30',12,0,1,6,0,0]]),
    points:T(['day','hour','branch','delta','kind'],[['2026-10-05',13,0,100,0],['2026-10-05',13,0,-30,1],['2026-10-06',13,1,-20,2],['2026-10-06',13,1,10,3],['2026-09-30',13,0,40,0]]),
    reviews:T(['day','hour','branch','status','used'],[['2026-10-06',13,0,1,1],['2026-10-06',13,1,0,0],['2026-10-07',13,0,2,0]]),
    requests:T(['day','hour','branch','status','handledMin'],[['2026-10-06',13,0,1,10],['2026-10-07',13,0,2,30],['2026-10-07',13,1,0,null]]),
    shifts:T(['day','hour','branch','staff','workedH','breakMin','auto','open'],[['2026-10-05',9,0,0,8,30,0,0],['2026-10-06',9,0,0,9,0,1,0],['2026-10-06',10,1,1,4,10,0,1],['2026-09-30',9,0,0,7,0,0,0]]),
    newCust:T(['day','ordered'],[['2026-10-05',1],['2026-10-06',0],['2026-09-30',1]])};
  return p;
}
const M2=()=>A.build(payload2());
test('8) complaints / reviews / requests / new customers: totals, response time, previous period, branch filter, hour filter',()=>{
  const m=M2(); const c=A.complaintStats(m,{});
  assert.equal(c.cur.total,3); assert.equal(c.cur.resolved,1); assert.equal(c.cur.unresolved,2); assert.equal(c.cur.avgH,2); assert.equal(c.cur.toStaff,1); assert.equal(c.cur.toCC,1); assert.equal(c.prev.total,1);
  assert.equal(c.daily.cur[2],2,'2 complaints on 2026-10-07 (3rd day of the window)'); assert.equal(c.byBranch[0].name,'فرع 1');
  const b1=A.complaintStats(m,{branch:[1]}); assert.equal(b1.cur.total,1);
  assert.equal(A.complaintStats(m,{hr:[9,9]}).cur.total,1,'hour range filter applies to tables that have an hour');
  const r=A.reviewStats(m,{}); assert.deepEqual([r.total,r.pending,r.approved,r.rejected,r.used],[3,1,1,1,1]);
  const q=A.requestStats(m,{}); assert.deepEqual([q.total,q.fresh,q.accepted,q.declined,q.avgMin],[3,1,1,1,20]);
  const n=A.newCustomerStats(m,{branch:[1],type:[1]}); assert.equal(n.total,2,'new customers have no branch / order columns, so those slicers do not touch them'); assert.equal(n.ordered,1); assert.equal(n.prevTotal,1);
});
test('9) points: earned / redeemed follow the same rules as the old site report (revoke lowers earned, refund lowers redeemed)',()=>{
  const m=M2(), p=A.pointsStats(m,{});
  assert.equal(p.earned,100-20,'100 earned minus 20 revoked on cancel'); assert.equal(p.redeemed,30-10,'30 redeemed minus 10 refunded on cancel'); assert.equal(p.prevEarned,40); assert.equal(p.outstanding,900);
  assert.equal(A.pointsStats(m,{branch:[0]}).earned,100);
});
test('10) deposits, receipts waiting review, ratings + low-rated list, shifts + staff hours, menu detail (size / flavor / discount / item rating)',()=>{
  const m=M2(), d=A.depositStats(m,{});
  assert.equal(d.total,2); assert.equal(d.approved,1); assert.equal(d.pending,1); assert.equal(d.amount,50); assert.equal(d.pendingAmount,80); assert.equal(d.payReview,1);
  const r=A.ratingStats(m,{}); assert.equal(r.n,2); assert.equal(r.avg,3.5); assert.equal(r.low.length,1); assert.equal(r.low[0].comment,'الأكل اتأخر'); assert.equal(r.low[0].stars,2);
  assert.equal(A.ratingStats(m,{branch:[1]}).low.length,0,'low-rated list follows the slicers');
  const s=A.shiftStats(m,{}); assert.equal(s.shifts,3); assert.equal(s.workedH,21); assert.equal(s.auto,1); assert.equal(s.prevWorkedH,7);
  const sara=s.rows.find(x=>x.name==='سارة'); assert.equal(sara.shifts,2); assert.equal(sara.workedH,17); assert.equal(sara.orders,2); assert.ok(sara.perHour>0);
  assert.equal(A.shiftStats(m,{branch:[1]}).shifts,1); assert.equal(s.log[0].day,'2026-10-06');
  const mn=A.menuStats(m,{}); assert.equal(mn.menuDiscount,10); assert.equal(mn.discLines,1); assert.equal(mn.orderDiscount,20);
  const burger=mn.items.find(x=>x.name==='برجر'); assert.equal(burger.qty,5); assert.equal(burger.rating,4.5); assert.equal(burger.ratings,10); assert.equal(mn.items.find(x=>x.name==='بيتزا').rating,null);
  assert.deepEqual(mn.sizes.map(x=>x.name+':'+x.qty).sort(),['صغير:2','كبير:3']); assert.deepEqual(mn.flavors.map(x=>x.name+':'+x.qty),['حار:1']);
  assert.equal(A.menuStats(m,{branch:[1]}).items.length,1);
});
test('11) server: complaints / points / reviews / requests / shifts / deposits / sizes / discounts are packed with the right codes',async()=>{
  const iso=h=>'2026-10-10T'+h+':00:00.000Z';
  const DB={
    orders:[{id:'o1',order_number:'MX-1',branch_id:'b1',order_type:'delivery',total:100,subtotal:90,delivery_fee:10,discount:0,order_status:'delivered',created_at:iso('10'),business_date:'2026-10-10',customer_id:'c1',deposit_status:'approved',deposit_amount:40,payment_status:'ok',rating:2,rating_comment:'بارد'}],
    branches:[{id:'b1',name:'فرع 1'},{id:'b2',name:'فرع 2'}],staff:[{id:'s1',name:'سارة',branch_id:'b1',active:true}],customers:[{id:'c1',name:'علي',order_count:1,created_at:iso('09'),points:70}],
    order_items:[{order_id:'o1',item_id:'m1',name_snapshot:'برجر',qty:2,total:100,price_snapshot:45,old_price_snapshot:50,size_snapshot:'كبير',flavor_snapshot:'حار'}],menu_items:[{id:'m1',name:'برجر',category_id:'k1'}],
    item_ratings:[{item_id:'m1',stars:5},{item_id:'m1',stars:4}],
    complaints:[{id:1,status:'closed',branch_id:'b1',created_at:iso('11'),closed_at:iso('13'),assigned_to:'s1',routed_staff:true,routed_callcenter:false}],
    points_ledger:[{delta:50,branch_id:'b1',reason:'order',created_at:iso('10')},{delta:-20,branch_id:'b2',reason:'cancel_revoke',created_at:iso('12')}],
    google_reviews:[{status:'approved',used:true,branch_id:'b1',created_at:iso('10')}],order_requests:[{status:'accepted',branch_id:'b1',created_at:iso('10'),handled_at:iso('11')}],
    shifts:[{id:'sh1',staff_id:'s1',branch_id:'b1',started_at:'2026-10-10T08:00:00.000Z',ended_at:'2026-10-10T16:00:00.000Z',break_seconds:1800,status:'closed',auto_closed:true}]};
  lib.sb=async q=>{const t=String(q).split('?')[0],pr=new URLSearchParams(String(q).split('?')[1]||''),off=+pr.get('offset')||0,lim=+pr.get('limit')||1e9;return JSON.parse(JSON.stringify((DB[t]||[]).slice(off,off+lim)))};
  delete require.cache[require.resolve('../api/_analytics')];
  const P=await require('../api/_analytics').data({from:'2026-10-05',to:'2026-10-11'}), m=A.build(P);
  assert.equal(P.dims.branches.length,2,'every branch is a slicer value even with no orders'); const o=m.orders[0];
  assert.equal(o.dep,2); assert.equal(o.depAmt,40); assert.deepEqual(P.lowRated,[[0,'بارد',2,0]]);   // [صف، تعليق، نجوم، مخفي؟]
  assert.deepEqual(m.byOrder[0][0].slice(3),[0,0,10],'size idx, flavor idx, menu discount (5 x 2)'); assert.equal(m.dims.sizes[0],'كبير'); assert.equal(m.dims.flavors[0],'حار'); assert.deepEqual(m.dims.itemRating[0],[4.5,2]);
  const c=m.tables.complaints[0]; assert.equal(c.resolved,1); assert.equal(c.respH,2); assert.equal(c.routed,1); assert.equal(m.dims.staff[c.staff],'سارة');
  assert.deepEqual(m.tables.points.map(x=>x.kind),[0,2]); assert.equal(m.tables.reviews[0].status,1); assert.equal(m.tables.requests[0].status,1); assert.equal(m.tables.requests[0].handledMin,60);
  const sh=m.tables.shifts[0]; assert.equal(sh.workedH,7.5); assert.equal(sh.breakMin,30); assert.equal(sh.auto,1); assert.equal(sh.open,0);
  assert.equal(m.tables.newCust.length,1); assert.equal(m.meta.pointsOutstanding,70); assert.equal(m.team[0].name,'سارة');
});
