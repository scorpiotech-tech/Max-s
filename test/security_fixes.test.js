// Tests for the 2026-10-03 security patch: payment status, receipt check, points double-spend, staff branch scope.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {testSB}=require('./_single_branch');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');

let DB, WRITES, PATCH_RESULT, FAIL_ITEMS, RPC_CHAT;
function reset(){
  WRITES=[]; PATCH_RESULT=null; FAIL_ITEMS=false; RPC_CHAT=false;
  DB={
    branches:[{id:'b1',name:'B1',active:true,hours:[]},{id:'b2',name:'B2',active:true,hours:[]}],
    shifts:[{id:'sh1',branch_id:'b1',staff_id:'s1',status:'open',break_started_at:null}],
    customers:[{id:'cu1',phone:'01012345678',name:'Ali',points:100,order_count:0,pass_hash:'x'}], orders:[{id:'o-b1',branch_id:'b1'},{id:'o-b2',branch_id:'b2'}],
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}], menu_categories:[{id:'c1',active:true}],
    item_sizes:[], item_flavors:[], offers:[],
    payment_methods:[{id:'p1',type:'cash',active:true},{id:'p2',type:'online',active:true}],
    delivery_areas:[], callcenter_managers:[], order_items:[], branch_item_stops:[],
    staff:[{id:'s1',branch_id:'b1',active:true,name:'S',phone:'01'}], complaints:[{id:'c-b1',branch_id:'b1'},{id:'c-b2',branch_id:'b2'}],
  };
}
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0];
  if(o&&o.method==='POST'&&table==='rpc/append_complaint_chat'){WRITES.push({table,body:JSON.parse(o.body)});if(RPC_CHAT)return [{id:JSON.parse(o.body).p_id,chat:JSON.parse(o.body).p_msg}];const e=new Error('missing');e.status=404;throw e;}
  if(o&&o.method==='POST'){if(FAIL_ITEMS&&table==='order_items')throw Object.assign(new Error('boom'),{status:500});const body=JSON.parse(o.body);WRITES.push({table,body});if(table==='orders')return [{id:'ord1',...body}];return null;}
  if(o&&o.method==='PATCH'){WRITES.push({table,patch:JSON.parse(o.body),q:String(q)});return PATCH_RESULT&&PATCH_RESULT(table,String(q),JSON.parse(o.body))||[];}
  if(o&&o.method==='DELETE'){WRITES.push({table,deleted:String(q)});return [];}
  const params=new URLSearchParams(String(q).split('?')[1]||''); let rows=DB[table]||[];
  for(const [col,val] of params){ if(['select','order','limit'].includes(col))continue;
    rows=rows.filter(r=>{ if(!(col in r))return true; if(val==='is.null')return r[col]==null; if(val.startsWith('eq.'))return String(r[col])===decodeURIComponent(val.slice(3)); return true; }); }
  return JSON.parse(JSON.stringify(rows));
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:{mode:'manual',manualOpen:true}},loyalty:{enabled:true,pointValue:1,moneyEvery:100,pointsPerMoney:1}});
lib.customerFromTokenStrict=async()=>DB.customers[0];
lib.allBranchId=async()=>null;
lib.storageUpload=async()=>'http://x/file.png';
lib.privateUpload=async(name)=>name;   // private bucket: only the path is returned/stored
lib.getMenu=async()=>({categories:[{id:'c1',name:'Chicken',icon:'',active:true}],items:[
  {id:'m1',category_id:'c1',name:'Burger',active:true,stoppedIn:['b2'],spice:'both',flavors:[],spiceStops:{normal:[],hot:['b1']}},
  {id:'m2',category_id:'c1',name:'Fries',active:true,stoppedIn:[],spice:'none',flavors:[],spiceStops:{normal:[],hot:[]}}]});
const orders=require('../api/orders'), staff=require('../api/staff'), complaints=require('../api/complaints');

function call(handler,method,url,body,headers){
  const req=Readable.from([JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers=headers||{}; req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
const IMG='data:image/png;base64,iVBORw0KGgo=';
const mk=extra=>({customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',items:[{id:'m1',qty:1,price:1}],...extra});

test('payment_status sent by the browser is ignored (cash -> pending)',async()=>{
  reset(); const r=await call(orders,'POST','/api/orders?action=create',mk({payment_status:'confirmed'}));
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(WRITES.find(w=>w.table==='orders').body.payment_status,'pending');
});
test('online order: status is pending_review, receipt must be a real image data-URL',async()=>{
  reset(); let r=await call(orders,'POST','/api/orders?action=create',mk({payment_method_id:'p2',payment_status:'confirmed',payment_screenshot_url:IMG}));
  assert.equal(r.status,200,JSON.stringify(r.json));
  const o=WRITES.find(w=>w.table==='orders').body; assert.equal(o.payment_status,'pending_review'); assert.match(o.payment_screenshot_url,/^receipts\/[0-9]+-[a-f0-9]+\.png$/);   // a bare path, never a public link
  reset(); r=await call(orders,'POST','/api/orders?action=create',mk({payment_method_id:'p2',payment_screenshot_url:'data:text/html;base64,PHNjcmlwdD4='}));
  assert.equal(r.status,400); assert.equal(WRITES.some(w=>w.table==='orders'),false);
});
test('cash order never stores a receipt',async()=>{
  reset(); await call(orders,'POST','/api/orders?action=create',mk({payment_screenshot_url:IMG}));
  assert.equal(WRITES.find(w=>w.table==='orders').body.payment_screenshot_url,null);
});
test('points: spending uses a guarded update; a lost race refuses the order and saves nothing',async()=>{
  reset(); PATCH_RESULT=()=>[];   // someone else changed the balance every time -> guarded PATCH matches no row
  const r=await call(orders,'POST','/api/orders?action=create',mk({discount_type:'points',points_used:50}));
  assert.equal(r.status,409,JSON.stringify(r.json)); assert.equal(WRITES.some(w=>w.table==='orders'),false);
  assert.ok(WRITES.some(w=>w.table==='customers'&&/points=eq\.100/.test(w.q)));
});
test('points: successful spend deducts once and writes the ledger',async()=>{
  reset(); PATCH_RESULT=(t,q,body)=>t==='customers'&&'points' in body?[{id:'cu1',points:body.points}]:[];
  const r=await call(orders,'POST','/api/orders?action=create',mk({discount_type:'points',points_used:50}));
  assert.equal(r.status,200,JSON.stringify(r.json));
  const first=WRITES.find(w=>w.table==='customers'&&w.patch&&'points' in w.patch); assert.equal(first.patch.points,50);
  const led=WRITES.find(w=>w.table==='points_ledger').body; assert.equal(led.find(x=>x.reason==='redeem').delta,-50);
});
test('points: if saving the order fails, the reserved points are given back',async()=>{
  reset(); PATCH_RESULT=(t,q,body)=>t==='customers'&&'points' in body?[{id:'cu1',points:body.points}]:[];
  FAIL_ITEMS=true;
  const r=await call(orders,'POST','/api/orders?action=create',mk({discount_type:'points',points_used:50}));
  assert.equal(r.status,500); assert.ok(WRITES.some(w=>w.table==='orders'&&w.deleted));
  assert.ok(WRITES.filter(w=>w.table==='customers'&&w.patch&&'points' in w.patch).length>=2);
});
const staffHdr=()=>({authorization:'Bearer '+lib.issue('staff','s1')});
testSB('staff: bad status and orders of another branch are refused',async()=>{
  reset(); let r=await call(staff,'POST','/api/staff?action=order_status',{id:'o-b1',status:'hacked'},staffHdr()); assert.equal(r.status,400);
  r=await call(staff,'POST','/api/staff?action=order_status',{id:'o-b2',status:'preparing'},staffHdr()); assert.equal(r.status,403);
  r=await call(staff,'POST','/api/staff?action=order_status',{id:'o-b1',status:'preparing'},staffHdr()); assert.equal(r.status,200);
  r=await call(staff,'POST','/api/staff?action=payment_review',{id:'o-b2',approved:true},staffHdr()); assert.equal(r.status,403);
  r=await call(staff,'POST','/api/staff?action=close_complaint',{id:'c-b2'},staffHdr()); assert.equal(r.status,403);
});
test('complaints upload: private bucket, only images/audio',async()=>{
  reset(); const rf=global.fetch;
  global.fetch=async(u,o)=>({ok:true,status:200,json:async()=>JSON.parse(o.body).paths.map(p=>({path:p,signedURL:'/object/sign/maxs-private/'+p+'?token=t'})),text:async()=>''});
  try{
    let r=await call(complaints,'POST','/api/complaints?action=upload',{dataUrl:IMG}); assert.equal(r.status,200,JSON.stringify(r.json));
    assert.match(r.json.url,/\/object\/sign\/maxs-private\/complaints\/.+token=/);   // signed preview link, never a public one
    r=await call(complaints,'POST','/api/complaints?action=upload',{dataUrl:'data:text/html;base64,PGI+'}); assert.equal(r.status,400);
  }finally{global.fetch=rf}
});

test('admin token of a disabled/removed admin is refused',async()=>{
  reset(); DB.admins=[{id:'ad1',active:true}];
  delete require.cache[require.resolve('../api/site')]; const site=require('../api/site');
  const h=()=>({authorization:'Bearer '+lib.issue('admin','ad1')});
  let r=await call(site,'POST','/api/site?action=active_state',{},h()); assert.notEqual(r.status,401,JSON.stringify(r.json));
  DB.admins=[{id:'ad1',active:false}];
  r=await call(site,'POST','/api/site?action=active_state',{},h()); assert.equal(r.status,401);
  DB.admins=[]; r=await call(site,'POST','/api/site?action=active_state',{},h()); assert.equal(r.status,401);
});

test('complaint message: uses the atomic SQL function when it exists, falls back when it does not',async()=>{
  reset(); RPC_CHAT=true;
  let r=await call(complaints,'POST','/api/complaints?action=message',{id:'c-b1',text:'hello'});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(WRITES.some(w=>w.table==='rpc/append_complaint_chat'));
  assert.equal(WRITES.some(w=>w.table==='complaints'&&w.patch),false);
  reset(); RPC_CHAT=false;   // SQL not applied yet -> old two-step write still works
  PATCH_RESULT=(t,q,b)=>t==='complaints'?[{id:'c-b1',...b}]:[];
  r=await call(complaints,'POST','/api/complaints?action=message',{id:'c-b1',text:'hello'});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(WRITES.some(w=>w.table==='complaints'&&w.patch&&w.patch.chat));
});
test('cron endpoint: refuses without the secret, runs with it',async()=>{
  reset(); const cron=require('../api/cron'); const S=require('../api/_sched'), SH=require('../api/_shifts'); let ran=0; S.sweep=async()=>{ran++}; SH.sweepShifts=async()=>{ran++};
  delete process.env.CRON_SECRET; let r=await call(cron,'GET','/api/cron',{}, {authorization:'Bearer x'}); assert.equal(r.status,401);
  process.env.CRON_SECRET='s3cret-s3cret'; r=await call(cron,'GET','/api/cron',{}, {authorization:'Bearer wrong'}); assert.equal(r.status,401); assert.equal(ran,0);
  r=await call(cron,'GET','/api/cron',{}, {authorization:'Bearer s3cret-s3cret'}); assert.equal(r.status,200); assert.equal(ran,2);
});
test('staff login: wrong code refused, right code gives a token',async()=>{
  reset(); DB.staff=[{id:'s1',branch_id:'b1',active:true,name:'S',phone:'01055555555',code_hash:await lib.hashCode('1234')}];
  let r=await call(staff,'POST','/api/staff?action=login',{phone:'01055555555',code:'0000'}); assert.equal(r.status,401);
  r=await call(staff,'POST','/api/staff?action=login',{phone:'01055555555',code:'1234'}); assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(r.json.token);
});

testSB('staff stops: always the staff member own branch, never one sent in the request',async()=>{
  reset();
  let r=await call(staff,'POST','/api/staff?action=stops_set',{item_id:'m2',what:'item',active:false,branch_id:'b2'},staffHdr());
  assert.equal(r.status,200,JSON.stringify(r.json));
  const w=WRITES.find(x=>x.table==='branch_item_stops'&&x.body); assert.ok(w,'stop row written');
  assert.deepEqual(w.body.map(x=>x.branch_id),['b1']);
  reset(); r=await call(staff,'POST','/api/staff?action=stops_set',{category_id:'c1',what:'hot',active:false,branch_id:'b2'},staffHdr());
  assert.equal(r.status,200,JSON.stringify(r.json)); const sp=WRITES.find(x=>x.table==='branch_spice_stops'&&x.body);
  assert.ok(sp.body.every(x=>x.branch_id==='b1'));
});
testSB('staff stops_list: reports this branch state per item (item, normal, hot)',async()=>{
  reset(); const r=await call(staff,'GET','/api/staff?action=stops_list',{},staffHdr());
  assert.equal(r.status,200,JSON.stringify(r.json)); const m1=r.json.items.find(i=>i.id==='m1'),m2=r.json.items.find(i=>i.id==='m2');
  assert.equal(m1.off,false); assert.equal(m1.hot_off,true); assert.equal(m1.has_hot,true); assert.equal(m2.has_hot,false);
});

test('receipt: if Storage is down the order still saves with the inline image',async()=>{
  reset(); const real=lib.privateUpload; lib.privateUpload=async()=>{throw new Error('storage down')};
  delete require.cache[require.resolve('../api/orders')]; const ord2=require('../api/orders');
  const r=await call(ord2,'POST','/api/orders?action=create',mk({payment_method_id:'p2',payment_screenshot_url:IMG})); lib.privateUpload=real;
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(WRITES.find(w=>w.table==='orders').body.payment_screenshot_url,IMG);
});

testSB('end shift: refused while orders / complaints / receipts / google reviews are open, allowed when all clear',async()=>{
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',staff_id:'s1',status:'open',ended_at:null,break_seconds:0,break_started_at:null}];
  DB.orders=[{id:'o1',branch_id:'b1',order_status:'new',payment_status:'pending'}]; DB.complaints=[]; DB.google_reviews=[];
  let r=await call(staff,'POST','/api/staff?action=end_shift',{},staffHdr()); assert.equal(r.status,409,JSON.stringify(r.json)); assert.match(r.json.error,/أوردر/);
  DB.orders=[]; DB.complaints=[{id:'c1',branch_id:'b1',status:'in_progress'}];
  r=await call(staff,'POST','/api/staff?action=end_shift',{},staffHdr()); assert.equal(r.status,409); assert.match(r.json.error,/شكوى/);
  DB.complaints=[]; DB.google_reviews=[{id:'g2',status:'pending',branch_id:'b2'}];
  r=await call(staff,'POST','/api/staff?action=end_shift',{},staffHdr()); assert.equal(r.status,200,'a review of ANOTHER branch must not block this branch');
  DB.google_reviews=[{id:'g1',status:'pending',branch_id:'b1'}];
  r=await call(staff,'POST','/api/staff?action=end_shift',{},staffHdr()); assert.equal(r.status,409); assert.match(r.json.error,/تقييم/);
  DB.google_reviews=[]; PATCH_RESULT=(t,q,b)=>t==='shifts'?[{id:'sh1',...b}]:[];
  r=await call(staff,'POST','/api/staff?action=end_shift',{},staffHdr()); assert.equal(r.status,200,JSON.stringify(r.json));
});

testSB('busy now -> available now: the break is logged in shifts.breaks (count + details in the shift archive, not only the duration)',async()=>{
  reset(); const t0=new Date(Date.now()-600e3).toISOString();
  DB.shifts=[{id:'sh1',branch_id:'b1',staff_id:'s1',status:'open',ended_at:null,break_seconds:60,break_started_at:t0,breaks:[{started_at:'x',ended_at:'y',duration_seconds:60}]}];
  PATCH_RESULT=(t,q,b)=>t==='shifts'?[{id:'sh1',...b}]:[];
  const r=await call(staff,'POST','/api/staff?action=busy_set',{busy:false},staffHdr());
  assert.equal(r.status,200,JSON.stringify(r.json));
  const w=WRITES.find(x=>x.table==='shifts'&&x.patch&&x.patch.break_started_at===null);
  assert.ok(w,'the open break is closed');
  assert.equal(w.patch.breaks.length,2,'the old break is kept and the new one is added');
  assert.equal(w.patch.breaks[1].started_at,t0); assert.ok(w.patch.breaks[1].duration_seconds>=599&&w.patch.breaks[1].duration_seconds<700);
  assert.ok(w.patch.break_seconds>=659);
});

// Google-review screenshot link: must be a clean https URL (no quotes/spaces/brackets) so it can't break out of an HTML attribute.
test('review screenshot URL pattern rejects attribute break-out', () => {
  const re = /^https:\/\/[^\s"'<>`\\]+$/i;
  assert.ok(re.test('https://example.com/a/b.jpg?x=1'));
  assert.ok(!re.test('https://a.com/x" onerror="alert(1)'));
  assert.ok(!re.test("https://a.com/x' onerror='alert(1)"));
  assert.ok(!re.test('https://a.com/x onerror=alert(1)'));
  assert.ok(!re.test('https://a.com/<script>'));
});

// Login-code policy for admin / call-center / staff accounts.
test('weakCode rejects short, repeated and obvious codes', () => {
  const {weakCode}=require('../api/_lib');
  for (const c of ['1','1234','12345','111111','123456','000000','654321','']) assert.ok(weakCode(c), 'should reject '+JSON.stringify(c));
  for (const c of ['482915','73820461','Maxs#2026']) assert.equal(weakCode(c), '', 'should accept '+c);
});
