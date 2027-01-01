// Deposit for cash orders (api/_deposit.js) + the waiting states: rules, create flow, branch decision, gating, UI wiring.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

let DB, WRITES, SETTINGS, PUSH;
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function reset(){
  WRITES=[]; PUSH=[]; SETTINGS={mode:'manual',manualOpen:true,scheduling:{}};
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true,hours:[]}],
    shifts:[{id:'sh1',branch_id:'b1',staff_id:'s1',status:'open',break_started_at:null}],
    customers:[{id:'cu1',phone:'01012345678',name:'Ali',pass_hash:'x',points:0,order_count:0}], orders:[],
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'s0',item_id:'m1',name:'Single',extra_price:0,active:true}], item_flavors:[],
    offers:[], payment_methods:[{id:'p1',type:'cash',active:true,name:'كاش'},{id:'p2',type:'online',active:true,name:'فودافون كاش'}],
    delivery_areas:[], order_items:[], branch_item_stops:[], points_ledger:[],
  };
}
// tiny filter engine: eq / neq / in / gte / not.is.null / is.null on columns the fake rows really have
function match(r,params){
  for(const [col,val] of params){
    if(['select','order','limit'].includes(col)||!(col in r))continue;
    if(val==='not.is.null'&&r[col]==null)return false; if(val==='is.null'&&r[col]!=null)return false;
    if(val.startsWith('eq.')&&String(r[col])!==decodeURIComponent(val.slice(3)))return false;
    if(val.startsWith('neq.')&&String(r[col])===decodeURIComponent(val.slice(4)))return false;
    if(val.startsWith('in.(')&&!val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col])))return false;
    if(val.startsWith('gte.')&&!(String(r[col])>=decodeURIComponent(val.slice(4))))return false;
  }
  return true;
}
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0], params=new URLSearchParams(String(q).split('?')[1]||'');
  if(o&&o.method==='POST'){
    const body=JSON.parse(o.body); WRITES.push({table,body});
    if(table==='orders'){
      if(DB.__noDepositCols&&('deposit_status' in body))throw Object.assign(new Error('Could not find the \'deposit_status\' column of \'orders\' in the schema cache'),{status:400,data:{code:'PGRST204'}});
      const row={id:'ord'+(DB.orders.length+1),created_at:new Date().toISOString(),...body}; DB.orders.push(row); return [JSON.parse(JSON.stringify(row))];
    }
    if(table==='customers'){const c={id:'cu9',points:0,order_count:0,...body};DB.customers.push(c);return [c];}
    return null;
  }
  if(o&&o.method==='PATCH'){
    const body=JSON.parse(o.body); WRITES.push({table,patch:body,q:String(q)});
    const rows=(DB[table]||[]).filter(r=>match(r,params)); rows.forEach(r=>Object.assign(r,body));
    return JSON.parse(JSON.stringify(rows));
  }
  if(o&&o.method==='DELETE'){WRITES.push({table,deleted:String(q)});DB[table]=(DB[table]||[]).filter(r=>!match(r,params));return [];}
  let rows=(DB[table]||[]).filter(r=>match(r,params));
  if(params.get('order')==='created_at.desc')rows=rows.slice().sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
  const sel=params.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:SETTINGS},loyalty:{enabled:false}});
lib.customerFromToken=async(req,phone)=>DB.customers.find(c=>c.phone===String(phone||'').replace(/\D/g,''))||null;
lib.customerFromTokenStrict=async()=>null;
lib.allBranchId=async()=>null;
lib.privateUpload=async p=>'/private/'+p;
lib.notifyNewOrder=async o=>{PUSH.push({kind:'new',...o});};
lib.notifyOrderStatus=async(id,status)=>{PUSH.push({kind:'status',id,status});};
const DEPO=require('../api/_deposit');
const orders=require('../api/orders');
const callcenter=require('../api/callcenter');
const ccAuth=()=>({authorization:'Bearer '+lib.issue('callcenter','cc1')});
function call(handler,method,url,body,headers){
  const req=Readable.from([JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers=headers||{}; req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
const create=(over={})=>call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',password:'secret123',items:[{id:'m1',qty:16,size_id:'s0'}],...over});   // 16 x 100 = 1600
const DEP={method_id:'p2',amount:500,receipt:PNG};
const ordWrite=()=>WRITES.find(w=>w.table==='orders'&&w.body).body;
const day=n=>new Date(Date.now()-n*86400000).toISOString();

test('inNight: Cairo hour inside the window, also across midnight, equal hours = no rule',()=>{
  const at=h=>{for(let k=0;k<48;k++){const d=new Date(Date.UTC(2026,0,15,0,0)+k*3600e3);if(lib.tzParts(d).h===h)return d;}};
  assert.equal(DEPO.inNight(at(2),2,4),true); assert.equal(DEPO.inNight(at(3),2,4),true);
  assert.equal(DEPO.inNight(at(4),2,4),false); assert.equal(DEPO.inNight(at(1),2,4),false); assert.equal(DEPO.inNight(at(12),2,4),false);
  assert.equal(DEPO.inNight(at(23),22,3),true); assert.equal(DEPO.inNight(at(1),22,3),true); assert.equal(DEPO.inNight(at(5),22,3),false);
  assert.equal(DEPO.inNight(at(3),3,3),false);
});
test('rules: under the limit -> normal order, nothing special saved',async()=>{
  reset(); const r=await create({items:[{id:'m1',qty:2,size_id:'s0'}]});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(r.json.data.status,'new');
  const o=ordWrite(); assert.equal(o.order_status,'new'); assert.ok(!('deposit_status' in o));
});
test('rules: total >= limit needs a deposit; the server refuses with the reason and saves nothing',async()=>{
  reset(); const r=await create();
  assert.equal(r.status,409); assert.equal(r.json.need_deposit,true); assert.equal(r.json.deposit_reason,'over_limit'); assert.equal(r.json.total,1600);
  assert.match(r.json.error,/ديبوزت/);
  assert.ok(!WRITES.some(w=>w.table==='orders'||w.table==='customers'));
});
test('exactly the limit counts (>=), one pound under does not',async()=>{
  reset(); SETTINGS.scheduling={deposit_limit:1600};
  assert.equal((await create()).status,409);
  reset(); SETTINGS.scheduling={deposit_limit:1601};
  assert.equal((await create()).status,200);
});
test('with a valid deposit: waits for review, deposit saved, receipt kept, cash order stays cash',async()=>{
  reset(); const r=await create({deposit:DEP});
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.data.status,'awaiting_deposit'); assert.equal(r.json.data.awaiting_deposit,true); assert.equal(r.json.data.deposit_amount,500);
  const o=ordWrite();
  assert.equal(o.order_status,'awaiting_deposit'); assert.equal(o.deposit_status,'pending'); assert.equal(o.deposit_amount,500); assert.equal(o.deposit_reason,'over_limit');
  assert.equal(o.payment_method_id,'p1'); assert.equal(o.payment_status,'pending'); assert.match(o.payment_screenshot_url,/^\/private\/receipts\//);
  assert.match(o.notes,/إيداع 500/); assert.match(o.notes,/فودافون كاش/);
  const p=PUSH.find(x=>x.kind==='new'); assert.match(p.titleOverride,/مراجعة الإيداع/); assert.match(p.bodyExtra,/محوّل 500/); assert.match(p.bodyExtra,/متبقي كاش 1100/);
});
test('deposit amount is optional now (customer does not type it); if an old page sends one it must be sane: negative, more than the total, text are rejected',async()=>{
  for(const amount of [0,null,undefined,1,250.5,1600]){reset(); const r=await create({deposit:{...DEP,amount}}); assert.equal(r.status,200,'amount '+amount+' '+JSON.stringify(r.json));}
  for(const amount of [-5,1601,'abc']){reset(); const r=await create({deposit:{...DEP,amount}}); assert.equal(r.status,400,'amount '+amount); assert.ok(!WRITES.some(w=>w.table==='orders'));}
});
test('deposit must use an active ONLINE method and a real image receipt',async()=>{
  reset(); assert.equal((await create({deposit:{...DEP,method_id:'p1'}})).status,400);          // cash is not a transfer method
  reset(); assert.equal((await create({deposit:{...DEP,method_id:'nope'}})).status,400);
  reset(); DB.payment_methods[1].active=false; assert.equal((await create({deposit:DEP})).status,400);
  reset(); assert.equal((await create({deposit:{...DEP,receipt:undefined}})).status,400);
  reset(); assert.equal((await create({deposit:{...DEP,receipt:'data:text/html;base64,AAAA'}})).status,400);
  reset(); assert.equal((await create({deposit:{...DEP,receipt:null}})).status,400);
  assert.ok(!WRITES.some(w=>w.table==='orders'));
});
test('per-branch limit: branch b1 allows bigger cash orders than the site default',async()=>{
  reset(); SETTINGS.scheduling={deposit_by_branch:{b1:{deposit_limit:5000}}};
  const r=await create(); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(ordWrite().order_status,'new');
  reset(); SETTINGS.scheduling={deposit_by_branch:{b2:{deposit_limit:5000}}};
  assert.equal((await create()).status,409);                      // another branch's override does not apply
  reset(); SETTINGS.scheduling={deposit_limit:0};                  // 0 = no limit
  assert.equal((await create()).status,200);
});
test('online orders keep their own receipt flow - no deposit rules',async()=>{
  reset(); const r=await create({payment_method_id:'p2',payment_screenshot_url:PNG});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(r.json.data.awaiting_payment,true); assert.equal(r.json.data.status,'new');
  assert.equal(ordWrite().order_status,'new'); assert.ok(!('deposit_status' in ordWrite()));
});
test('night rule: window + order amount + delivery fee must all match (unit, fixed times)',async()=>{
  reset(); const at=h=>{for(let k=0;k<48;k++){const d=new Date(Date.UTC(2026,0,15,0,0)+k*3600e3);if(lib.tzParts(d).h===h)return d;}};
  const ev=(h,total,fee)=>DEPO.evaluate({settings:SETTINGS,branchId:'b1',customerId:null,total,deliveryFee:fee,when:at(h)});
  assert.deepEqual((await ev(3,600,60)).reasons,['night']);
  assert.deepEqual((await ev(3,500,60)).reasons,[]);   // order must be MORE than 500
  assert.deepEqual((await ev(3,600,50)).reasons,[]);   // delivery must be MORE than 50
  assert.deepEqual((await ev(1,600,60)).reasons,[]);   // before 2 AM
  assert.deepEqual((await ev(4,600,60)).reasons,[]);   // from 4 AM (closing) on
  assert.deepEqual((await ev(12,600,60)).reasons,[]);
  SETTINGS.scheduling={deposit_by_branch:{b1:{night_min_order:300,night_min_delivery:20}}};
  assert.deepEqual((await ev(3,350,25)).reasons,['night']);   // this branch has lower night thresholds
});
test('after N full cancels in the same business day (default 2): the next order needs a deposit; fewer than N, or 0 = rule off, does not',async()=>{
  const ev=(c,s)=>DEPO.evaluate({settings:s||SETTINGS,branchId:'b1',customerId:'cu1',total:200,deliveryFee:0,when:new Date(),cancelsToday:c});
  reset();
  assert.deepEqual((await ev(0)).reasons,[]); assert.deepEqual((await ev(1)).reasons,[]);       // one cancel is not enough any more
  assert.deepEqual((await ev(2)).reasons,['after_cancel']); assert.deepEqual((await ev(3)).reasons,['after_cancel']);
  SETTINGS.scheduling={cancel_daily_limit:3};                                                    // the limit is the admin setting
  assert.deepEqual((await ev(2)).reasons,[]); assert.deepEqual((await ev(3)).reasons,['after_cancel']);
  SETTINGS.scheduling={cancel_daily_limit:0}; assert.deepEqual((await ev(9)).reasons,[]);        // 0 = rule off
  reset(); assert.deepEqual((await DEPO.evaluate({settings:SETTINGS,branchId:'b1',customerId:null,total:200,deliveryFee:0,when:new Date(),cancelsToday:5})).reasons,[]);   // guest: nothing to count
});
test('after_cancel end to end: 2 counted cancels today -> the order needs a deposit; a rejected receipt / deposit is not a cancel; 1 cancel -> normal order',async()=>{
  const now=new Date().toISOString(), c=(id,by)=>({id,customer_id:'cu1',order_status:'cancelled',cancelled_by:by,cancelled_at:now,created_at:day(0.1)});
  reset(); DB.orders=[c('o1','customer'),c('o2','staff')];
  const a=await create({items:[{id:'m1',qty:1,size_id:'s0'}]}); assert.equal(a.status,409); assert.equal(a.json.deposit_reason,'after_cancel');
  const b=await create({items:[{id:'m1',qty:1,size_id:'s0'}],deposit:{...DEP,amount:50}}); assert.equal(b.status,200,JSON.stringify(b.json)); assert.equal(ordWrite().deposit_reason,'after_cancel');
  reset(); DB.orders=[c('o1','customer'),c('o2','receipt_rejected'),c('o3','deposit_rejected')];   // only ONE counted cancel
  assert.equal((await create({items:[{id:'m1',qty:1,size_id:'s0'}]})).status,200);
  reset(); DB.orders=[c('o1','callcenter'),c('o2','customer')];                                      // call center cancels count too
  assert.equal((await create({items:[{id:'m1',qty:1,size_id:'s0'}]})).status,409);
});
test('important customer: big order skips the deposit and waits for branch approval; others need a deposit',async()=>{
  reset(); DB.orders=[{id:'o1',customer_id:'cu1',order_status:'delivered',total:9000,created_at:day(5)}];
  const r=await create(); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.data.status,'awaiting_approval'); assert.equal(r.json.data.awaiting_approval,true);
  const o=ordWrite(); assert.equal(o.order_status,'awaiting_approval'); assert.equal(o.deposit_reason,'vip_waiver'); assert.equal(o.deposit_amount,0); assert.equal(o.deposit_status,'pending'); assert.ok(!o.payment_screenshot_url);
  assert.match(PUSH.find(x=>x.kind==='new').titleOverride,/موافقة الفرع/);
  reset(); DB.orders=[{id:'o1',customer_id:'cu1',order_status:'delivered',total:3000,created_at:day(5)}];            // not important enough
  assert.equal((await create()).status,409);
  reset(); DB.orders=[{id:'o1',customer_id:'cu1',order_status:'delivered',total:9000,created_at:day(45)}];           // too old (30 days)
  assert.equal((await create()).status,409);
  reset(); DB.orders=[{id:'o1',customer_id:'cu1',order_status:'cancelled',cancelled_by:'receipt_rejected',total:9000,created_at:day(5)}];   // cancelled orders do not count
  assert.equal((await create()).status,409);
});
test('important customer per branch: the branch can set its own amount',async()=>{
  reset(); SETTINGS.scheduling={deposit_by_branch:{b1:{vip_amount:2000}}}; DB.orders=[{id:'o1',customer_id:'cu1',order_status:'delivered',total:2500,created_at:day(3)}];
  assert.equal((await create()).json.data.status,'awaiting_approval');
});
test('important customer still needs a deposit for the OTHER reasons (2 cancels today)',async()=>{
  const now=new Date().toISOString();
  reset(); DB.orders=[{id:'o0',customer_id:'cu1',order_status:'delivered',total:9000,created_at:day(5)},
    {id:'o1',customer_id:'cu1',order_status:'cancelled',cancelled_by:'customer',cancelled_at:now,created_at:day(0.2)},
    {id:'o2',customer_id:'cu1',order_status:'cancelled',cancelled_by:'staff',cancelled_at:now,created_at:day(0.1)}];
  const r=await create(); assert.equal(r.status,409); assert.equal(r.json.deposit_reason,'after_cancel');
});
test('waiting orders have their own cap (2) and are not counted as active orders',async()=>{
  reset(); DB.orders=[{id:'w1',customer_id:'cu1',order_status:'awaiting_deposit',created_at:day(0.1)},{id:'w2',customer_id:'cu1',order_status:'awaiting_approval',created_at:day(0.1)}];
  const r=await create({deposit:DEP}); assert.equal(r.status,409); assert.equal(r.json.too_many_waiting,true);
  reset(); DB.orders=[{id:'w1',customer_id:'cu1',order_status:'awaiting_deposit',created_at:day(0.1)},{id:'w2',customer_id:'cu1',order_status:'awaiting_deposit',created_at:day(0.1)}];
  const n=await create({items:[{id:'m1',qty:1,size_id:'s0'}]});      // a normal small order is still allowed: waiting orders are not "active"
  assert.equal(n.status,200,JSON.stringify(n.json));
});
test('deposit columns missing (SQL not run): clear error, nothing half-saved',async()=>{
  reset(); DB.__noDepositCols=true; const r=await create({deposit:DEP});
  assert.equal(r.status,500); assert.match(r.json.error,/2026-10-18_deposit\.sql/);
  assert.equal(DB.orders.length,0);
  reset(); DB.__noDepositCols=true; const ok=await create({items:[{id:'m1',qty:1,size_id:'s0'}]});     // orders that need no deposit never touch the new columns
  assert.equal(ok.status,200);
});
test('branch decision: approve -> a normal NEW order, customer + branch notified',async()=>{
  reset(); await create({deposit:DEP}); PUSH.length=0;
  const r=await DEPO.decide({orderId:'ord1',approved:true,by:'Sara'});
  assert.deepEqual(r,{ok:true,status:'new'});
  const o=DB.orders[0]; assert.equal(o.order_status,'new'); assert.equal(o.deposit_status,'approved'); assert.equal(o.deposit_decided_by,'Sara'); assert.ok(o.deposit_decided_at);
  assert.ok(PUSH.some(p=>p.kind==='status'&&p.status==='deposit_approved')); assert.ok(PUSH.some(p=>p.kind==='new'&&p.orderNumber));
});
test('branch decision: reject needs a reason, cancels, stamps deposit_rejected, shows the reason, is not counted as a cancel',async()=>{
  reset(); await create({deposit:DEP});
  const noWhy=await DEPO.decide({orderId:'ord1',approved:false,reason:'  ',by:'Sara'}); assert.equal(noWhy.err[0],400); assert.equal(DB.orders[0].order_status,'awaiting_deposit');
  const r=await DEPO.decide({orderId:'ord1',approved:false,reason:'المبلغ المحوّل مش ظاهر في الإيصال',by:'Sara'}); assert.deepEqual(r,{ok:true,status:'cancelled'});
  const o=DB.orders[0]; assert.equal(o.order_status,'cancelled'); assert.equal(o.deposit_status,'rejected'); assert.equal(o.deposit_reject_reason,'المبلغ المحوّل مش ظاهر في الإيصال'); assert.equal(o.cancelled_by,'deposit_rejected');
  assert.ok(PUSH.some(p=>p.kind==='status'&&p.status==='cancelled'));
  const ev=await DEPO.evaluate({settings:SETTINGS,branchId:'b1',customerId:'cu1',total:200,deliveryFee:0,when:new Date()});
  assert.deepEqual(ev.reasons,[]);                                  // the next order needs no deposit because of this rejection
  assert.doesNotMatch(R('api/orders.js'),/COUNTED_CANCEL_BY=\[[^\]]*deposit_rejected/);
});
test('branch decision: only while waiting - a second decision / a normal order is refused',async()=>{
  reset(); await create({deposit:DEP}); await DEPO.decide({orderId:'ord1',approved:true,by:'a'});
  assert.equal((await DEPO.decide({orderId:'ord1',approved:false,reason:'x',by:'b'})).err[0],409);
  assert.equal((await DEPO.decide({orderId:'nope',approved:true,by:'a'})).err[0],404);
  assert.equal(DB.orders[0].order_status,'new');
});
test('waiting orders cannot be received / sent / delivered / cancelled by hand (call center)',async()=>{
  reset(); await create({deposit:DEP}); DB.callcenter_managers=[{id:'cc1',active:true,branch_id:null,name:'CC',permissions:{orders:true,orders_cancel:true}}];
  for(const status of ['preparing','out_for_delivery','delivered']){
    const r=await call(callcenter,'POST','/api/callcenter?action=order_status',{id:'ord1',status},ccAuth()); assert.equal(r.status,409,status); assert.match(r.json.error,/مراجعة الإيداع/);
  }
  const c=await call(callcenter,'POST','/api/callcenter?action=order_cancel',{id:'ord1',reason:'x'},ccAuth()); assert.equal(c.status,409);
  assert.equal(DB.orders[0].order_status,'awaiting_deposit');
});
test('call center can approve / reject through its own action',async()=>{
  reset(); await create({deposit:DEP}); DB.callcenter_managers=[{id:'cc1',active:true,branch_id:null,name:'CC',permissions:{orders:true}}];
  const bad=await call(callcenter,'POST','/api/callcenter?action=deposit_decide',{id:'ord1',approved:false},ccAuth()); assert.equal(bad.status,400);
  const ok=await call(callcenter,'POST','/api/callcenter?action=deposit_decide',{id:'ord1',approved:true},ccAuth()); assert.equal(ok.status,200,JSON.stringify(ok.json)); assert.equal(DB.orders[0].order_status,'new');
  reset(); await create({deposit:DEP}); DB.callcenter_managers=[{id:'cc1',active:true,branch_id:null,name:'CC',permissions:{reports:true}}];
  assert.equal((await call(callcenter,'POST','/api/callcenter?action=deposit_decide',{id:'ord1',approved:true},ccAuth())).status,403);   // no orders permission
});
test('tracking shows the deposit info of a waiting order (best-effort)',async()=>{
  reset(); await create({deposit:DEP}); const tok=lib.issueCustomerToken(DB.customers[0]);
  lib.customerFromToken=async()=>DB.customers[0];
  const r=await call(orders,'GET','/api/orders?action=track_by_phone&phone=01012345678',{}, {authorization:'Bearer '+tok});
  assert.equal(r.status,200,JSON.stringify(r.json)); const o=r.json.data[0];
  assert.equal(o.status,'awaiting_deposit'); assert.equal(o.deposit_status,'pending'); assert.equal(o.deposit_amount,500); assert.equal(o.deposit_reason,'over_limit');
});
test('wiring: nothing that moves live orders can see a waiting order, the day cannot end with one',()=>{
  assert.match(R('api/_dayclose.js'),/order_status=in\.\(new,preparing,out_for_delivery,awaiting_deposit,awaiting_approval\)/);
  assert.match(R('api/staff.js'),/_deposit'\)\.waitErr\(b\.id\)/); assert.match(R('api/staff.js'),/action==='deposit_decide'&&req\.method==='POST'/);
  const gated=R('api/staff.js').match(/GATED_SHIFT=new Set\(\[([^\]]*)\]\)/); assert.ok(gated,'GATED_SHIFT list');
  for(const a of ['branch_message_send','deposit_decide','order_status_msg','busy_set']) assert.ok(gated[1].includes("'"+a+"'"),a+' needs an open shift like the other decisions');
  assert.doesNotMatch(R('api/_sched.js'),/awaiting_/);                                           // the schedule sweep only touches new / preparing / out_for_delivery
});
test('UI wiring: menu deposit sheet, track banner, staff + call-center review',()=>{
  const m=R('public/menu/js/06-order.js');
  assert.match(m,/function openDepositSheet\(/); assert.match(m,/deposit:dep\|\|undefined/); assert.match(m,/r\.status===409&&e\.need_deposit/); assert.match(m,/o\.awaiting_deposit\|\|o\.awaiting_approval/);
  assert.match(m,/d\.status==='awaiting_deposit'\|\|d\.status==='awaiting_approval'\) return;/);
  const t=require('./_pages').page('public/track/index.html'); assert.match(t,/function waitBranchHtml\(/); assert.match(t,/awaiting_deposit:'مستني مراجعة الإيداع/); assert.match(t,/awaiting_approval:'مستني موافقة الفرع/);
  const s=R('public/staff/js/04-orders.js'); assert.match(s,/function isWaitDep\(/); assert.match(s,/&&!isWaitDep\(o\)\)\.sort/); assert.match(s,/decideDeposit\(/);
  assert.match(R('public/staff/js/06-shift-chat.js'),/api\('deposit_decide'/);
  const c=R('public/call-center/js/02-nav-orders.js'); assert.match(c,/ACTIVE_ST = \[[^\]]*awaiting_deposit[^\]]*awaiting_approval/); assert.match(c,/ccDecideDeposit\(/); assert.match(c,/function ccDepBlock\(/);
});
