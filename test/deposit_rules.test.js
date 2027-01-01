// Item 9: the deposit (down payment) rules for CASH orders, applied by the server at order creation.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

// ---- tiny fake database (eq / neq / gte / in / is.null filters, order, limit) ----
let DB, WRITES, SETTINGS;
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const DAY=86400000, ago=d=>new Date(Date.now()-d*DAY).toISOString();
function reset(scheduling){
  WRITES=[]; SETTINGS={mode:'manual',manualOpen:true,scheduling:Object.assign({same_day_only:false},scheduling||{})};
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true,hours:[]}],
    shifts:[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}],
    customers:[{id:'cuA',phone:'01011112222',name:'A',points:0,pass_hash:'scrypt:x'}],
    orders:[],
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'s0',item_id:'m1',name:'Single',extra_price:0,active:true}],
    item_flavors:[], offers:[],
    payment_methods:[{id:'cash',type:'cash',active:true,name:'كاش'},{id:'vf',type:'online',active:true,name:'فودافون كاش'},{id:'off',type:'online',active:false,name:'موقوف'}],
    delivery_areas:[{id:'a1',branch_id:'b1',name:'Area',fee:20,active:true},{id:'a60',branch_id:'b1',name:'Far',fee:60,active:true},{id:'a100',branch_id:'b1',name:'Farther',fee:100,active:true}],
    order_items:[], branch_item_stops:[],
  };
}
const filt=(rows,params)=>{
  for(const [col,val] of params){
    if(['select','order','limit'].includes(col))continue;
    rows=rows.filter(r=>{
      if(val==='is.null')return r[col]==null; if(val==='not.is.null')return r[col]!=null;
      if(val.startsWith('eq.'))return !(col in r)||String(r[col])===decodeURIComponent(val.slice(3));
      if(val.startsWith('neq.'))return String(r[col])!==decodeURIComponent(val.slice(4));
      if(val.startsWith('gte.'))return !(col in r)||String(r[col])>=decodeURIComponent(val.slice(4));
      if(val.startsWith('in.('))return !(col in r)||val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col]));
      return true;
    });
  }
  return rows;
};
lib.sb=async(q,o)=>{
  q=String(q); const table=q.split('?')[0].replace(/^rpc\//,'rpc:'), params=new URLSearchParams(q.split('?')[1]||'');
  if(o&&o.method==='POST'){
    const body=JSON.parse(o.body); WRITES.push({table,body});
    if(table==='orders'){ if(DB.__orderError)throw DB.__orderError; return [{id:'ord1',...body}]; }
    if(table==='customers')return [{id:'cuNew',points:0,order_count:0,...body}];
    return null;
  }
  if(o&&o.method==='PATCH'){ WRITES.push({table,patch:JSON.parse(o.body),q}); return []; }
  if(o&&o.method==='DELETE'){ WRITES.push({table,deleted:q}); return []; }
  if(table.startsWith('rpc:'))return null;
  let rows=filt(DB[table]||[],params);
  const ord=params.get('order'); if(ord){ const [c,dir]=ord.split('.'); rows=[...rows].sort((a,b)=>(String(a[c]||'')<String(b[c]||'')?-1:1)*(dir==='desc'?-1:1)); }
  const lim=Number(params.get('limit')||0); if(lim)rows=rows.slice(0,lim);
  const sel=params.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:SETTINGS},loyalty:{enabled:false}});
lib.customerFromToken=async(req,phone)=>DB.customers.find(c=>c.phone===String(phone||'').replace(/\D/g,''))||null;
lib.customerFromTokenStrict=async()=>null;
const DEP=require('../api/_deposit'), SCH=require('../api/_sched');
const orders=require('../api/orders');

let ipN=0;
function call(body){
  const req=Readable.from([JSON.stringify(body||{})]); req.method='POST'; req.url='/api/orders?action=create'; req.headers={'x-forwarded-for':'8.8.'+(++ipN>>8)+'.'+(ipN&255)}; req.socket={remoteAddress:'1.2.3.4'};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(orders(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
// qty x 100 EGP burger. type 'pickup' (fee 0) or 'delivery' (area fee).
const mk=(over)=>({customer:{phone:'01011112222',name:'A'},branch_id:'b1',order_type:'pickup',payment_method_id:'cash',items:[{id:'m1',qty:15,size_id:'s0'}],...over});
const dep=(over)=>({deposit:{method_id:'vf',amount:200,receipt:PNG,...over}});
const orderWrite=()=>(WRITES.find(w=>w.table==='orders')||{}).body;
const noSideEffects=()=>assert.ok(!WRITES.some(w=>['orders','customers','points_ledger','order_items'].includes(w.table)),'nothing is saved when the deposit is missing');
// Cairo-time helper for the pure tests
const cairo=(h,mi)=>SCH.cairoDate(2026,6,15,h,mi||0);
const cfg=(o)=>Object.assign({deposit_limit:1500,vip_amount:8000,vip_days:30,night_start_hour:2,night_end_hour:4,night_min_order:500,night_min_delivery:50},o||{});
const noon=cairo(12,0);

// =============== pure rules (DEP.evaluate: the server decides; settings come from SCH.depositSettings) ===============
const S=(sched)=>({mode:'manual',manualOpen:true,scheduling:Object.assign({same_day_only:false},sched||{})});
const ev=(o)=>DEP.evaluate({settings:S(o.cfg),branchId:'b1',customerId:o.cid===undefined?'cuA':o.cid,total:o.total,deliveryFee:o.fee||0,when:o.when||noon,cancelsToday:o.cancels||0});
test('over_limit: from 1500 EGP up (the total, delivery included), 1499 passes, limit 0 switches the rule off',async()=>{
  reset();
  assert.equal((await ev({total:1499})).needDeposit,false);
  const r=await ev({total:1500}); assert.equal(r.needDeposit,true); assert.deepEqual(r.reasons,['over_limit']); assert.equal(r.primary,'over_limit');
  assert.equal((await ev({total:9000})).needDeposit,true);
  assert.equal((await ev({total:9000,cfg:{deposit_limit:0}})).needDeposit,false);
});
test('night rule: 02:00 included, 01:59 and 04:00 not; total must be ABOVE 500 and delivery ABOVE 50',async()=>{
  reset(); const n=(when,total,fee)=>ev({when,total,fee});
  assert.equal((await n(cairo(1,59),600,60)).needDeposit,false,'before 2 AM');
  assert.deepEqual((await n(cairo(2,0),600,60)).reasons,['night']);
  assert.equal((await n(cairo(3,59),600,60)).needDeposit,true);
  assert.equal((await n(cairo(4,0),600,60)).needDeposit,false,'at closing time');
  assert.equal((await n(cairo(3,0),500,60)).needDeposit,false,'total exactly 500 is not above');
  assert.equal((await n(cairo(3,0),501,60)).needDeposit,true);
  assert.equal((await n(cairo(3,0),600,50)).needDeposit,false,'delivery exactly 50 is not above');
  assert.equal((await n(cairo(3,0),600,0)).needDeposit,false,'pickup has no delivery fee');
});
test('night window can wrap past midnight and start === end switches it off',async()=>{
  reset(); const n=async(h,c)=>(await ev({when:cairo(h,0),total:600,fee:60,cfg:c})).needDeposit;
  const w={night_start_hour:22,night_end_hour:4};
  assert.equal(await n(23,w),true); assert.equal(await n(1,w),true); assert.equal(await n(5,w),false);
  assert.equal(await n(3,{night_start_hour:3,night_end_hour:3}),false);
});
test('after_cancel: after the daily cancel limit (default 2) the next order needs a deposit even when small; 1 cancel does not; limit 0 switches it off',async()=>{
  reset();
  let r=await ev({total:80,cancels:2}); assert.equal(r.needDeposit,true); assert.deepEqual(r.reasons,['after_cancel']);
  assert.equal((await ev({total:80,cancels:1})).needDeposit,false);
  assert.equal((await ev({total:80,cancels:3,cfg:{cancel_daily_limit:3}})).needDeposit,true);
  assert.equal((await ev({total:80,cancels:2,cfg:{cancel_daily_limit:3}})).needDeposit,false);
  assert.equal((await ev({total:80,cancels:9,cfg:{cancel_daily_limit:0}})).needDeposit,false,'0 = rule off');
  assert.equal((await ev({total:80,cancels:5,cid:null})).needDeposit,false,'a customer with no account has no history');
});
test('important customer: waived ONLY when over_limit is the sole reason (night / after_cancel are never waived); amount 0 = nobody is important',async()=>{
  const vip=(n)=>{ reset(); DB.orders=[{id:'v1',customer_id:'cuA',branch_id:'b1',total:n,order_status:'delivered',created_at:ago(3)}]; };
  vip(8000); let r=await ev({total:2000}); assert.equal(r.needDeposit,false); assert.equal(r.waiver,true); assert.equal(r.primary,'vip_waiver'); assert.deepEqual(r.reasons,[]);
  vip(7999.99); assert.equal((await ev({total:2000})).needDeposit,true);
  vip(50000); r=await ev({total:2000,cancels:2}); assert.equal(r.needDeposit,true,'cancels today still need it'); assert.deepEqual(r.reasons,['after_cancel']);
  vip(50000); r=await ev({total:2000,fee:60,when:cairo(3,0)}); assert.equal(r.needDeposit,true,'night is never waived'); assert.deepEqual(r.reasons,['night']);
  vip(50000); assert.equal((await ev({total:2000,cfg:{vip_amount:0}})).needDeposit,true);
});
test('several reasons are all reported',async()=>{
  reset(); const r=await ev({total:2000,fee:60,when:cairo(3,0),cancels:2});
  assert.deepEqual(r.reasons,['over_limit','night','after_cancel']);
});
test('important customer total: real (not cancelled) orders of the last N days, all branches, only this customer',async()=>{
  reset();
  DB.orders=[
    {id:'a',customer_id:'cuA',branch_id:'b1',total:3000,order_status:'delivered',created_at:ago(2)},
    {id:'b',customer_id:'cuA',branch_id:'b2',total:2500,order_status:'new',created_at:ago(10)},
    {id:'c',customer_id:'cuA',branch_id:'b1',total:9999,order_status:'cancelled',created_at:ago(3)},
    {id:'d',customer_id:'cuA',branch_id:'b1',total:7000,order_status:'delivered',created_at:ago(45)},
    {id:'e',customer_id:'cuB',branch_id:'b1',total:7000,order_status:'delivered',created_at:ago(1)}];
  assert.equal((await ev({total:2000})).waiver,false,'5500 in 30 days is below 8000');
  assert.equal((await ev({total:2000,cfg:{vip_days:60}})).waiver,true,'12500 in 60 days');
  assert.equal((await ev({total:2000,cfg:{vip_amount:5500}})).waiver,true,'exactly the amount counts');
  assert.equal((await ev({total:2000,cid:null,cfg:{vip_amount:1}})).waiver,false,'no account, no history');
});
test('parseDeposit: the amount is optional; when sent it must be 0..total; wallet and receipt are required',async()=>{
  reset();
  assert.equal((await DEP.parseDeposit({method_id:'vf',receipt:PNG},2000)).amount,0,'no amount typed (the new sheet) -> recorded as 0');
  assert.equal((await DEP.parseDeposit({method_id:'vf',amount:1,receipt:PNG},2000)).amount,1);
  assert.equal((await DEP.parseDeposit({method_id:'vf',amount:'250.456',receipt:PNG},2000)).amount,250.46);
  assert.equal((await DEP.parseDeposit({method_id:'vf',amount:2000,receipt:PNG},2000)).amount,2000);
  for(const bad of [-5,'abc',NaN]){ const r=await DEP.parseDeposit({method_id:'vf',amount:bad,receipt:PNG},2000); assert.equal(r.err&&r.err[0],400,String(bad)); }
  let r=await DEP.parseDeposit({method_id:'vf',amount:2001,receipt:PNG},2000); assert.match(r.err[1],/أكبر/);
  r=await DEP.parseDeposit({amount:100,receipt:PNG},2000); assert.match(r.err[1],/طريقة/);
  r=await DEP.parseDeposit({method_id:'vf',amount:100},2000); assert.match(r.err[1],/إيصال/);
  assert.equal((await DEP.parseDeposit({method_id:'cash',receipt:PNG},2000)).err[0],400,'cash is not a transfer wallet');
  assert.equal((await DEP.parseDeposit({method_id:'off',receipt:PNG},2000)).err[0],400,'a stopped wallet is refused');
  assert.equal((await DEP.parseDeposit({method_id:'vf',receipt:'data:text/html;base64,AAAA'},2000)).err[0],400,'not an image');
  for(const none of [null,undefined,'x',[]])assert.equal((await DEP.parseDeposit(none,2000)).none,true);
});

// =============== the real create flow ===============
const big=()=>({items:[{id:'m1',qty:20,size_id:'s0'}]});   // 2000 EGP
test('create: cash order of 2000 without a deposit -> 409 need_deposit with the reasons; NOTHING is saved',async()=>{
  reset(); const r=await call(mk(big()));
  assert.equal(r.status,409); assert.equal(r.json.need_deposit,true); assert.deepEqual(r.json.deposit_reasons,['over_limit']); assert.equal(r.json.deposit_reason,'over_limit'); assert.equal(r.json.total,2000);
  assert.match(r.json.error,/ديبوزت/); noSideEffects();
});
test('create: with wallet + receipt the order is accepted and WAITS for the branch (awaiting_deposit); the rest stays cash; the receipt goes to the review queue',async()=>{
  reset(); const r=await call(mk({...big(),...dep({amount:300})}));
  assert.equal(r.status,200,JSON.stringify(r.json));
  const o=orderWrite();
  assert.equal(o.total,2000); assert.equal(o.deposit_amount,300); assert.equal(o.deposit_reason,'over_limit'); assert.equal(o.deposit_status,'pending'); assert.equal(o.order_status,'awaiting_deposit');
  assert.equal(o.payment_method_id,'cash'); assert.equal(o.payment_status,'pending'); assert.ok(o.payment_screenshot_url); assert.match(o.notes,/إيداع 300/);
  assert.equal(r.json.data.status,'awaiting_deposit'); assert.equal(r.json.data.awaiting_deposit,true); assert.equal(r.json.data.awaiting_approval,false); assert.equal(r.json.data.awaiting_payment,false); assert.equal(r.json.data.deposit_amount,300);
});
test('create: the amount is optional (the new sheet sends none); a typed one is accepted up to the total; more than the total is refused',async()=>{
  reset(); let r=await call(mk({...big(),deposit:{method_id:'vf',receipt:PNG}})); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(r.json.data.deposit_amount,0); assert.equal(orderWrite().order_status,'awaiting_deposit');
  reset(); r=await call(mk({...big(),...dep({amount:1})})); assert.equal(r.status,200); assert.equal(r.json.data.deposit_amount,1);
  reset(); r=await call(mk({...big(),...dep({amount:2000})})); assert.equal(r.status,200); assert.equal(r.json.data.deposit_amount,2000);
  reset(); r=await call(mk({...big(),...dep({amount:2001})})); assert.equal(r.status,400); assert.match(r.json.error,/أكبر/); noSideEffects();
});
test('create: a missing wallet / receipt is refused; a cash, stopped or unknown wallet is not a valid transfer wallet; a bad image is refused; nothing is saved',async()=>{
  const bad=async(over,re)=>{ reset(); const r=await call(mk({...big(),...dep(over)})); assert.equal(r.status,400,JSON.stringify(over)); if(re)assert.match(r.json.error,re); noSideEffects(); };
  await bad({method_id:undefined},/طريقة/); await bad({receipt:undefined},/إيصال/);
  await bad({method_id:'cash'}); await bad({method_id:'off'}); await bad({method_id:'nope'});
  await bad({receipt:'data:text/html;base64,AAAA'},/JPG|PNG|WEBP/);
});
test('create: 1499 needs nothing and no deposit columns are written; delivery counts toward the total (1400 + 100 delivery = 1500)',async()=>{
  reset(); let r=await call(mk({items:[{id:'m1',qty:14,size_id:'s0'}]})); assert.equal(r.status,200);   // 1400 pickup
  let o=orderWrite(); assert.ok(!('deposit_status' in o)&&!('deposit_amount' in o)); assert.equal(o.order_status,'new'); assert.equal(r.json.data.awaiting_deposit,false); assert.equal(r.json.data.awaiting_payment,false);
  reset({night_start_hour:0,night_end_hour:0}); r=await call(mk({items:[{id:'m1',qty:14,size_id:'s0'}],order_type:'delivery',area_id:'a100',address:'x street'})); assert.equal(r.status,409); assert.equal(r.json.total,1500); assert.deepEqual(r.json.deposit_reasons,['over_limit']);
});
test('create: a full ONLINE payment of any size never asks for a deposit',async()=>{
  reset(); const r=await call(mk({items:[{id:'m1',qty:30,size_id:'s0'}],payment_method_id:'vf',payment_screenshot_url:PNG}));
  assert.equal(r.status,200,JSON.stringify(r.json)); const o=orderWrite(); assert.ok(!('deposit_status' in o)); assert.equal(o.payment_status,'pending_review'); assert.equal(r.json.data.awaiting_deposit,false);
});
test('create: important customer (8000 in 30 days) + over 1500 -> no deposit, waits for the branch (vip_waiver); old / cancelled orders do not make him important',async()=>{
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',branch_id:'b2',total:5000,order_status:'delivered',created_at:ago(5)},{id:'h2',customer_id:'cuA',branch_id:'b1',total:3000,order_status:'delivered',created_at:ago(20)}];
  let r=await call(mk(big())); assert.equal(r.status,200,JSON.stringify(r.json));
  let o=orderWrite(); assert.equal(o.deposit_reason,'vip_waiver'); assert.equal(o.deposit_status,'pending'); assert.equal(o.order_status,'awaiting_approval'); assert.equal(o.deposit_amount,0); assert.equal(o.payment_status,'pending'); assert.equal(o.payment_method_id,'cash');
  assert.equal(r.json.data.awaiting_approval,true); assert.equal(r.json.data.awaiting_deposit,false); assert.equal(r.json.data.awaiting_payment,false);
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',total:5000,order_status:'delivered',created_at:ago(5)},{id:'h2',customer_id:'cuA',total:3000,order_status:'delivered',created_at:ago(40)},{id:'h3',customer_id:'cuA',total:9000,order_status:'cancelled',cancelled_by:'receipt_rejected',created_at:ago(2)}];
  r=await call(mk(big())); assert.equal(r.status,409); assert.deepEqual(r.json.deposit_reasons,['over_limit']);
});
test('create: important customer who already cancelled the daily limit today still pays a deposit (after_cancel is not waived)',async()=>{
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',total:9000,order_status:'delivered',created_at:ago(5)},
    {id:'h2',customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:'customer',cancelled_at:new Date().toISOString(),created_at:ago(0.01)},
    {id:'h3',customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:'staff',cancelled_at:new Date().toISOString(),created_at:ago(0.01)}];
  const r=await call(mk(big())); assert.equal(r.status,409); assert.deepEqual(r.json.deposit_reasons,['after_cancel']);
});
test('create: after 2 cancels today (customer / staff / call center) the next order needs a deposit even when small; 1 cancel, a rejected receipt or yesterday\'s cancels do not; a new customer has no history',async()=>{
  const cx=(by,id,at)=>({id,customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:by,cancelled_at:at||new Date().toISOString(),created_at:ago(0.01)});
  const small=()=>mk({items:[{id:'m1',qty:1,size_id:'s0'}]});
  reset(); DB.orders=[cx('staff','c1'),cx('callcenter','c2')];
  let r=await call(small()); assert.equal(r.status,409); assert.deepEqual(r.json.deposit_reasons,['after_cancel']);
  r=await call(mk({items:[{id:'m1',qty:1,size_id:'s0'}],...dep({amount:20})})); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(orderWrite().deposit_reason,'after_cancel');
  reset(); DB.orders=[cx('customer','c1')]; r=await call(small()); assert.equal(r.status,200,'one cancel is below the limit');
  reset(); DB.orders=[cx('receipt_rejected','c1'),cx('receipt_rejected','c2'),cx('deposit_rejected','c3')]; r=await call(small()); assert.equal(r.status,200,'a rejected receipt / deposit is not a cancellation');
  reset(); DB.orders=[cx('staff','c1',ago(3)),cx('staff','c2',ago(3))]; r=await call(small()); assert.equal(r.status,200,'cancels of an earlier day do not count');
  reset({cancel_daily_limit:0}); DB.orders=[cx('staff','c1'),cx('staff','c2'),cx('staff','c3')]; r=await call(small()); assert.equal(r.status,200,'limit 0 = rule off');
  reset(); r=await call(mk({customer:{phone:'01099998888',name:'New'},password:'q7Vx-m29kz',items:[{id:'m1',qty:1,size_id:'s0'}]})); assert.equal(r.status,200,'a new customer has no history');
});
test('create: night rule uses Cairo time — per-branch window around "now" asks, a window elsewhere does not',async()=>{
  const nowH=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hourCycle:'h23'}).format(new Date()))%24;
  const body=()=>mk({order_type:'delivery',area_id:'a60',address:'x street',items:[{id:'m1',qty:6,size_id:'s0'}]});   // 600 + 60 delivery
  reset({deposit_by_branch:{b1:{night_start_hour:nowH,night_end_hour:(nowH+2)%24,deposit_limit:0}}});
  let r=await call(body()); assert.equal(r.status,409); assert.deepEqual(r.json.deposit_reasons,['night']);
  reset({deposit_by_branch:{b1:{night_start_hour:(nowH+5)%24,night_end_hour:(nowH+7)%24,deposit_limit:0}}});
  r=await call(body()); assert.equal(r.status,200,'now is outside that window');
});
test('create: deposit settings are read per branch (limit 3000 lets 2000 through; limit 0 never asks)',async()=>{
  reset({deposit_by_branch:{b1:{deposit_limit:3000}}}); let r=await call(mk(big())); assert.equal(r.status,200);
  reset({deposit_limit:3000}); r=await call(mk(big())); assert.equal(r.status,200,'site-wide value');
  reset({deposit_limit:0}); r=await call(mk({items:[{id:'m1',qty:50,size_id:'s0'}]})); assert.equal(r.status,200);
});
test('create: if the deposit SQL was not run the customer gets a clear message instead of a crash',async()=>{
  reset(); DB.__orderError=Object.assign(new Error('column "deposit_amount" of relation "orders" does not exist'),{status:400});
  const r=await call(mk({...big(),...dep()})); assert.equal(r.status,500); assert.match(r.json.error,/2026-10-18_deposit\.sql/);
});

// =============== the menu page ===============
// The deposit UI is a sheet built in public/menu/js/06-order.js (openDepositSheet). The customer picks a transfer method and
// uploads the receipt; he no longer types an amount (the server accepts the call without one and records 0).
const order=read('public/menu/js/06-order.js'), html=read('public/menu/index.html');
function fnBody(src,name){ const i=src.indexOf('function '+name+'('); assert.ok(i>=0,'missing function '+name); const next=src.indexOf('\nfunction ',i+10); return src.slice(i,next>0?next:undefined); }
test('menu: a 409 need_deposit answer opens the deposit sheet (nothing else is sent), and a rejected deposit reopens it',()=>{
  assert.match(order,/r\.status===409&&e\.need_deposit\)\{\s*window\._depNeed=e;\s*openDepositSheet\(e\);\s*return;/);
  assert.match(order,/dep&&\(r\.status===400\|\|r\.status===413\)/);
  assert.match(order,/openDepositSheet\(window\._depNeed\|\|\{total\}\)/);
});
test('menu: the order sends the deposit only for cash orders, and only once (the flag is cleared before the request)',()=>{
  assert.match(order,/const dep = \(!isOnline && window\._deposit\) \? window\._deposit : null; window\._deposit = null;/);
  assert.match(order,/deposit:dep\|\|undefined/);
});
test('menu: submitDeposit refuses without a wallet or a receipt, and otherwise stores {method_id, receipt} and re-sends the order',()=>{
  const body=fnBody(order,'submitDeposit');
  assert.match(body,/!window\._depMethod\)\{\s*toast\([^)]*\);\s*return;/);
  assert.match(body,/!window\._depReceipt\)\{\s*toast\([^)]*\);\s*return;/);
  assert.match(body,/window\._deposit=\{method_id:window\._depMethod,receipt:window\._depReceipt\}/);
  assert.ok(body.includes('placeOrder()'));
  assert.ok(body.indexOf('window._deposit=')<body.indexOf('placeOrder()'),'the deposit is stored BEFORE the order is sent again');
});
test('menu: the deposit sheet lists only active ONLINE wallets, shows a "call the call center" message when there is none, and every handler it uses exists',()=>{
  const body=fnBody(order,'openDepositSheet');
  assert.match(body,/m\.type==='online'&&m\.active!==false/);
  assert.ok(body.includes('!methods.length'));
  for(const fn of ['closeDepositSheet','depRenderMethods','depPick','depCopy','onDepFile','submitDeposit'])assert.ok(order.includes('function '+fn+'('),fn+' is defined');
  for(const h of ['onDepFile(event)','submitDeposit(','closeDepositSheet()'])assert.ok(body.includes(h),h+' is wired in the sheet');
  assert.ok(!html.includes('id="depositBox"'),'the old inline deposit box is gone from the page');
});
test('menu: no leftover code points at the removed amount box (depAmount / depositAmount)',()=>{
  const all=order+read('public/menu/js/05-entry.js');
  assert.ok(!/getElementById\('depositAmount'\)/.test(all),'depositAmount is gone');
});
