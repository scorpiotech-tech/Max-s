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
const dep=(over)=>({deposit_method_id:'vf',deposit_amount:200,payment_screenshot_url:PNG,...over});
const orderWrite=()=>(WRITES.find(w=>w.table==='orders')||{}).body;
const noSideEffects=()=>assert.ok(!WRITES.some(w=>['orders','customers','points_ledger','order_items'].includes(w.table)),'nothing is saved when the deposit is missing');
// Cairo-time helper for the pure tests
const cairo=(h,mi)=>SCH.cairoDate(2026,6,15,h,mi||0);
const cfg=(o)=>Object.assign({deposit_limit:1500,vip_amount:8000,vip_days:30,night_start_hour:2,night_end_hour:4,night_min_order:500,night_min_delivery:50},o||{});
const noon=cairo(12,0);

// =============== pure rules ===============
test('over_limit: from 1500 EGP up (the total, delivery included), 1499 passes, limit 0 switches the rule off',()=>{
  const d=t=>DEP.decide({isOnline:false,total:t,deliveryFee:0,when:noon,cfg:cfg(),afterCancel:false,vipTotal:0});
  assert.equal(d(1499).required,false); assert.equal(d(1500).required,true); assert.deepEqual(d(1500).reasons,['over_limit']); assert.equal(d(9000).required,true);
  assert.equal(DEP.decide({isOnline:false,total:9000,deliveryFee:0,when:noon,cfg:cfg({deposit_limit:0}),afterCancel:false,vipTotal:0}).required,false);
});
test('online orders are never touched (already prepaid in full)',()=>{
  assert.equal(DEP.decide({isOnline:true,total:99999,deliveryFee:90,when:cairo(3,0),cfg:cfg(),afterCancel:true,vipTotal:0}).required,false);
});
test('night rule: 02:00 included, 01:59 and 04:00 not; total must be ABOVE 500 and delivery ABOVE 50',()=>{
  const n=(when,total,fee)=>DEP.decide({isOnline:false,total,deliveryFee:fee,when,cfg:cfg(),afterCancel:false,vipTotal:0});
  assert.equal(n(cairo(1,59),600,60).required,false,'before 2 AM');
  assert.deepEqual(n(cairo(2,0),600,60).reasons,['night']);
  assert.equal(n(cairo(3,59),600,60).required,true);
  assert.equal(n(cairo(4,0),600,60).required,false,'at closing time');
  assert.equal(n(cairo(3,0),500,60).required,false,'total exactly 500 is not above');
  assert.equal(n(cairo(3,0),501,60).required,true);
  assert.equal(n(cairo(3,0),600,50).required,false,'delivery exactly 50 is not above');
  assert.equal(n(cairo(3,0),600,0).required,false,'pickup has no delivery fee');
});
test('night window can wrap past midnight and start === end switches it off',()=>{
  const n=(h,c)=>DEP.decide({isOnline:false,total:600,deliveryFee:60,when:cairo(h,0),cfg:cfg(c),afterCancel:false,vipTotal:0}).required;
  assert.equal(n(23,{night_start_hour:22,night_end_hour:4}),true); assert.equal(n(1,{night_start_hour:22,night_end_hour:4}),true); assert.equal(n(5,{night_start_hour:22,night_end_hour:4}),false);
  assert.equal(n(3,{night_start_hour:3,night_end_hour:3}),false);
});
test('after_cancel alone requires a deposit even for a small order',()=>{
  const r=DEP.decide({isOnline:false,total:80,deliveryFee:0,when:noon,cfg:cfg(),afterCancel:true,vipTotal:0});
  assert.equal(r.required,true); assert.deepEqual(r.reasons,['after_cancel']); assert.ok(r.texts[0].includes('إلغاء'));
});
test('important customer: waived ONLY when over_limit is the sole reason (night / after_cancel are never waived); amount 0 = nobody is important',()=>{
  const v=(o)=>DEP.decide({isOnline:false,total:2000,deliveryFee:0,when:noon,cfg:cfg(o.cfg),afterCancel:!!o.ac,vipTotal:o.vip});
  let r=v({vip:8000}); assert.equal(r.required,false); assert.equal(r.waived,true); assert.deepEqual(r.reasons,['vip_waiver']);
  assert.equal(v({vip:7999.99}).required,true);
  assert.equal(v({vip:50000,ac:true}).required,true,'first order after a cancel still needs it');
  assert.equal(DEP.decide({isOnline:false,total:2000,deliveryFee:60,when:cairo(3,0),cfg:cfg(),afterCancel:false,vipTotal:50000}).required,true,'night is never waived');
  assert.equal(v({vip:50000,cfg:{vip_amount:0}}).required,true);
});
test('several reasons are all reported',()=>{
  const r=DEP.decide({isOnline:false,total:2000,deliveryFee:60,when:cairo(3,0),cfg:cfg(),afterCancel:true,vipTotal:0});
  assert.deepEqual(r.reasons,['over_limit','night','after_cancel']);
});
test('checkAmount: any amount above 0 up to the total is accepted',()=>{
  assert.equal(DEP.checkAmount(1,2000).amount,1); assert.equal(DEP.checkAmount('250.456',2000).amount,250.46); assert.equal(DEP.checkAmount(2000,2000).amount,2000);
  for(const bad of [0,-5,'abc',null,undefined,NaN])assert.ok(DEP.checkAmount(bad,2000).err,String(bad));
  assert.match(DEP.checkAmount(2001,2000).err,/أكبر/);
});

// =============== history lookups ===============
test('lastOrderCancelled: customer / staff / call-center cancels count; a rejected receipt, a legacy cancel and a live order do not',async()=>{
  reset();
  const set=(o)=>{DB.orders=[{id:'x',customer_id:'cuA',created_at:ago(1),...o}];return DEP.lastOrderCancelled('cuA')};
  assert.equal(await set({order_status:'cancelled',cancelled_by:'customer'}),true);
  assert.equal(await set({order_status:'cancelled',cancelled_by:'staff'}),true);
  assert.equal(await set({order_status:'cancelled',cancelled_by:'callcenter'}),true);
  assert.equal(await set({order_status:'cancelled',cancelled_by:'receipt_rejected'}),false);
  assert.equal(await set({order_status:'cancelled'}),false,'old cancel with no stamp');
  assert.equal(await set({order_status:'delivered'}),false);
  assert.equal(await DEP.lastOrderCancelled(null),false);
});
test('lastOrderCancelled: only the MOST RECENT order matters (the first order after a cancel, not every later one)',async()=>{
  reset();
  DB.orders=[{id:'o1',customer_id:'cuA',created_at:ago(5),order_status:'cancelled',cancelled_by:'customer'},{id:'o2',customer_id:'cuA',created_at:ago(2),order_status:'delivered'}];
  assert.equal(await DEP.lastOrderCancelled('cuA'),false);
  DB.orders.push({id:'o3',customer_id:'cuA',created_at:ago(1),order_status:'cancelled',cancelled_by:'staff'});
  assert.equal(await DEP.lastOrderCancelled('cuA'),true);
});
test('vipTotal: real (not cancelled) orders of the last N days, all branches, only this customer',async()=>{
  reset();
  DB.orders=[
    {id:'a',customer_id:'cuA',branch_id:'b1',total:3000,order_status:'delivered',created_at:ago(2)},
    {id:'b',customer_id:'cuA',branch_id:'b2',total:2500,order_status:'new',created_at:ago(10)},
    {id:'c',customer_id:'cuA',branch_id:'b1',total:9999,order_status:'cancelled',created_at:ago(3)},
    {id:'d',customer_id:'cuA',branch_id:'b1',total:7000,order_status:'delivered',created_at:ago(45)},
    {id:'e',customer_id:'cuB',branch_id:'b1',total:7000,order_status:'delivered',created_at:ago(1)}];
  assert.equal(await DEP.vipTotal('cuA',30,new Date()),5500);
  assert.equal(await DEP.vipTotal('cuA',60,new Date()),12500);
  assert.equal(await DEP.vipTotal(null,30,new Date()),0);
});

// =============== the real create flow ===============
test('create: cash order of 2000 without a deposit -> 400 need_deposit with the reasons; NOTHING is saved',async()=>{
  reset(); const r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}]}));
  assert.equal(r.status,400); assert.equal(r.json.need_deposit,true); assert.deepEqual(r.json.deposit.reasons,['over_limit']); assert.equal(r.json.deposit.total,2000);
  assert.match(r.json.error,/ديبوزت/); assert.ok(r.json.deposit.texts[0].includes('1500')); noSideEffects();
});
test('create: with wallet + amount + receipt the order is accepted; the rest stays cash; the receipt goes to the review queue',async()=>{
  reset(); const r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}],...dep({deposit_amount:300})}));
  assert.equal(r.status,200,JSON.stringify(r.json));
  const o=orderWrite();
  assert.equal(o.total,2000); assert.equal(o.deposit_amount,300); assert.equal(o.deposit_reason,'over_limit'); assert.equal(o.deposit_status,'pending');
  assert.equal(o.payment_method_id,'vf'); assert.equal(o.payment_status,'pending_review'); assert.ok(o.payment_screenshot_url);
  assert.equal(r.json.data.awaiting_payment,true); assert.equal(r.json.data.payment_status,'pending_review');
  assert.equal(r.json.data.deposit.amount,300); assert.equal(r.json.data.deposit.cash_due,1700); assert.equal(r.json.data.deposit.waived,false);
});
test('create: ANY amount is accepted (1 EGP) and the whole total too; more than the total is refused',async()=>{
  reset(); let r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}],...dep({deposit_amount:1})})); assert.equal(r.status,200); assert.equal(r.json.data.deposit.cash_due,1999);
  reset(); r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}],...dep({deposit_amount:2000})})); assert.equal(r.status,200); assert.equal(r.json.data.deposit.cash_due,0);
  reset(); r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}],...dep({deposit_amount:2001})})); assert.equal(r.status,400); assert.equal(r.json.need_deposit,true); assert.match(r.json.error,/أكبر/); noSideEffects();
  reset(); r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}],...dep({deposit_amount:0})})); assert.equal(r.status,400); assert.equal(r.json.need_deposit,true);
});
test('create: a missing piece (wallet / amount / receipt) is refused as need_deposit; a cash or stopped wallet is not a valid transfer wallet; a bad image is refused',async()=>{
  const big={items:[{id:'m1',qty:20,size_id:'s0'}]};
  for(const miss of ['deposit_method_id','deposit_amount','payment_screenshot_url']){
    reset(); const body=mk({...big,...dep()}); delete body[miss]; const r=await call(body);
    assert.equal(r.status,400,miss); assert.equal(r.json.need_deposit,true,miss); noSideEffects();
  }
  reset(); let r=await call(mk({...big,...dep({deposit_method_id:'cash'})})); assert.equal(r.status,400); assert.equal(r.json.need_deposit,true);
  reset(); r=await call(mk({...big,...dep({deposit_method_id:'off'})})); assert.equal(r.status,400); assert.equal(r.json.need_deposit,true);
  reset(); r=await call(mk({...big,...dep({deposit_method_id:'nope'})})); assert.equal(r.status,400); assert.equal(r.json.need_deposit,true);
  reset(); r=await call(mk({...big,...dep({payment_screenshot_url:'data:text/html;base64,AAAA'})})); assert.equal(r.status,400); assert.equal(r.json.need_deposit,true); noSideEffects();
});
test('create: 1499 needs nothing and no deposit columns are written; delivery counts toward the total (1400 + 100 delivery = 1500)',async()=>{
  reset(); let r=await call(mk({items:[{id:'m1',qty:14,size_id:'s0'}]})); assert.equal(r.status,200);   // 1400 pickup
  let o=orderWrite(); assert.ok(!('deposit_status' in o)&&!('deposit_amount' in o)); assert.equal(r.json.data.deposit,null); assert.equal(r.json.data.awaiting_payment,false);
  reset(); r=await call(mk({items:[{id:'m1',qty:14,size_id:'s0'}],order_type:'delivery',area_id:'a100',address:'x street'})); assert.equal(r.status,400); assert.equal(r.json.deposit.total,1500); assert.deepEqual(r.json.deposit.reasons,['over_limit']);
});
test('create: a full ONLINE payment of any size never asks for a deposit',async()=>{
  reset(); const r=await call(mk({items:[{id:'m1',qty:30,size_id:'s0'}],payment_method_id:'vf',payment_screenshot_url:PNG}));
  assert.equal(r.status,200,JSON.stringify(r.json)); const o=orderWrite(); assert.ok(!('deposit_status' in o)); assert.equal(o.payment_status,'pending_review'); assert.equal(r.json.data.deposit,null);
});
test('create: important customer (8000 in 30 days) + over 1500 -> no deposit, waits for the branch (vip_waiver); old / cancelled orders do not make him important',async()=>{
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',branch_id:'b2',total:5000,order_status:'delivered',created_at:ago(5)},{id:'h2',customer_id:'cuA',branch_id:'b1',total:3000,order_status:'delivered',created_at:ago(20)}];
  let r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}]})); assert.equal(r.status,200,JSON.stringify(r.json));
  let o=orderWrite(); assert.equal(o.deposit_reason,'vip_waiver'); assert.equal(o.deposit_status,'pending'); assert.ok(!('deposit_amount' in o)); assert.equal(o.payment_status,'pending'); assert.equal(o.payment_method_id,'cash');
  assert.equal(r.json.data.deposit.waived,true); assert.equal(r.json.data.deposit.awaiting_approval,true); assert.equal(r.json.data.awaiting_payment,false);
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',total:5000,order_status:'delivered',created_at:ago(5)},{id:'h2',customer_id:'cuA',total:3000,order_status:'delivered',created_at:ago(40)},{id:'h3',customer_id:'cuA',total:9000,order_status:'cancelled',cancelled_by:'receipt_rejected',created_at:ago(2)}];
  r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}]})); assert.equal(r.status,400); assert.deepEqual(r.json.deposit.reasons,['over_limit']);
});
test('create: important customer whose last order was cancelled still pays a deposit (after_cancel is not waived)',async()=>{
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',total:9000,order_status:'delivered',created_at:ago(5)},{id:'h2',customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:'customer',created_at:ago(1)}];
  const r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}]})); assert.equal(r.status,400); assert.deepEqual(r.json.deposit.reasons,['over_limit','after_cancel']);
});
test('create: first order after a cancellation needs a deposit even when small; the next one does not',async()=>{
  reset(); DB.orders=[{id:'h2',customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:'staff',created_at:ago(1)}];
  let r=await call(mk({items:[{id:'m1',qty:1,size_id:'s0'}]})); assert.equal(r.status,400); assert.deepEqual(r.json.deposit.reasons,['after_cancel']);
  r=await call(mk({items:[{id:'m1',qty:1,size_id:'s0'}],...dep({deposit_amount:20})})); assert.equal(r.status,200); assert.equal(orderWrite().deposit_reason,'after_cancel');
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:'staff',created_at:ago(3)},{id:'h2',customer_id:'cuA',total:100,order_status:'delivered',created_at:ago(1)}];
  r=await call(mk({items:[{id:'m1',qty:1,size_id:'s0'}]})); assert.equal(r.status,200,'a normal order in between ends it');
  reset(); DB.orders=[{id:'h1',customer_id:'cuA',total:100,order_status:'cancelled',cancelled_by:'receipt_rejected',created_at:ago(1)}];
  r=await call(mk({items:[{id:'m1',qty:1,size_id:'s0'}]})); assert.equal(r.status,200,'a rejected receipt is not a cancellation');
  reset(); r=await call(mk({customer:{phone:'01099998888',name:'New'},password:'q7Vx-m29kz',items:[{id:'m1',qty:1,size_id:'s0'}]})); assert.equal(r.status,200,'a new customer has no history');
});
test('create: night rule uses Cairo time — per-branch window around "now" asks, a window elsewhere does not',async()=>{
  const h=SCH.cairoDate; const nowH=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',hourCycle:'h23'}).format(new Date()))%24;
  const body=()=>mk({order_type:'delivery',area_id:'a60',address:'x street',items:[{id:'m1',qty:6,size_id:'s0'}]});   // 600 + 60 delivery
  reset({deposit_by_branch:{b1:{night_start_hour:nowH,night_end_hour:(nowH+2)%24,deposit_limit:0}}});
  let r=await call(body()); assert.equal(r.status,400); assert.deepEqual(r.json.deposit.reasons,['night']);
  reset({deposit_by_branch:{b1:{night_start_hour:(nowH+5)%24,night_end_hour:(nowH+7)%24,deposit_limit:0}}});
  r=await call(body()); assert.equal(r.status,200,'now is outside that window');
  assert.ok(h);
});
test('create: deposit settings are read per branch (limit 3000 lets 2000 through; limit 0 never asks)',async()=>{
  reset({deposit_by_branch:{b1:{deposit_limit:3000}}}); let r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}]})); assert.equal(r.status,200);
  reset({deposit_limit:3000}); r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}]})); assert.equal(r.status,200,'site-wide value');
  reset({deposit_limit:0}); r=await call(mk({items:[{id:'m1',qty:50,size_id:'s0'}]})); assert.equal(r.status,200);
});
test('create: if the deposit SQL was not run the customer gets a clear message instead of a crash',async()=>{
  reset(); DB.__orderError=Object.assign(new Error('column "deposit_amount" of relation "orders" does not exist'),{status:400});
  const r=await call(mk({items:[{id:'m1',qty:20,size_id:'s0'}],...dep()})); assert.equal(r.status,500); assert.match(r.json.error,/2026-10-18_deposit\.sql/);
});

// =============== the menu page ===============
const entry=read('public/menu/js/05-entry.js'), order=read('public/menu/js/06-order.js'), html=read('public/menu/index.html');
test('menu: the deposit box exists and every id the script uses is in the page',()=>{
  for(const id of ['depositBox','depositWhy','depositMethods','depositDetailsRow','depositDetailsText','depositAmount','depositRest','depositReceiptFile','depositReceiptName'])assert.ok(html.includes('id="'+id+'"'),id);
  assert.match(html,/onchange="onDepositFile\(event\)"/); assert.match(html,/oninput="depAmountChanged\(\)"/);
});
test('menu: a need_deposit answer reopens the payment sheet with the box; the order sends wallet + amount + receipt only for cash orders that asked',()=>{
  const nd=order.slice(order.indexOf('if(e.need_deposit){'),order.indexOf("if(r.status===401&&e.need_verify)"));
  assert.ok(nd.includes("openInfoSheet()")&&nd.includes("selectPayment(method.id,true)")&&nd.includes("window._dep=e.deposit||{}")&&nd.includes("renderDeposit()")&&nd.includes("return;"));
  assert.ok(nd.indexOf("openInfoSheet()")<nd.indexOf("window._dep=e.deposit"),'_dep is set AFTER the sheet is reopened (opening it resets the deposit state)');
  assert.match(order,/payment_screenshot_url:isOnline\?\(window\._paymentReceipt\|\|null\):\(\(window\._dep&&window\._depReceipt\)\|\|null\)/);
  assert.match(order,/deposit_method_id:\(!isOnline&&window\._dep\)\?window\._depMethodId:undefined/);
  assert.match(order,/depReset\(\)/); assert.match(entry,/depReset\(\);\n  document\.getElementById\('paymentReceiptName'\)/);
});
{
  const i=entry.indexOf('function depProblem'), j=entry.indexOf('function syncAreasForBranch'); assert.ok(i>0&&j>i);
  const mkP=(win,amount,cash=true)=>new Function('DB','window','document',entry.slice(i,j)+';return depProblem;')({paymentMethods:[{id:'c',type:cash?'cash':'online'}]},win,{getElementById:()=>({value:amount})});
  test('menu: depProblem lets the customer through only with wallet + amount (not above the total) + receipt; nothing is asked when no deposit is needed or he pays online',()=>{
    const base={_paymentMethodId:'c'};
    assert.equal(mkP({...base,_dep:null},'')(),'');
    assert.equal(mkP({...base,_dep:{total:2000},_depMethodId:'vf',_depReceipt:'x'},'300',false)(),'','online chosen -> nothing to check');
    assert.match(mkP({...base,_dep:{total:2000},_depMethodId:null,_depReceipt:'x'},'300')(),/وسيلة/);
    assert.match(mkP({...base,_dep:{total:2000},_depMethodId:'vf',_depReceipt:'x'},'')(),/المبلغ/);
    assert.match(mkP({...base,_dep:{total:2000},_depMethodId:'vf',_depReceipt:'x'},'2500')(),/أكبر/);
    assert.match(mkP({...base,_dep:{total:2000},_depMethodId:'vf',_depReceipt:null},'300')(),/إيصال/);
    assert.equal(mkP({...base,_dep:{total:2000},_depMethodId:'vf',_depReceipt:'x'},'300')(),'');
  });
}
