// Walkthrough (end to end, fake DB): all-branches employee covers every branch -> order -> deposit -> staff flow -> end/start business day.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const {testSB}=require('./_single_branch');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

let DB, WRITES, SETTINGS, PUSH;
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function reset(){
  WRITES=[]; PUSH=[]; SETTINGS={mode:'manual',manualOpen:true,scheduling:{}};
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true,hours:[]},{id:'b2',name:'فرع 2',active:true,hours:[]}],
    // the ONLY open shift is an all-branches employee's (branch_id = null)
    shifts:[{id:'shA',branch_id:null,staff_id:'sA',status:'open',break_started_at:null,started_at:new Date().toISOString()}],
    staff:[{id:'sA',name:'All',phone:'0101',active:true,all_branches:true,branch_id:null},{id:'sB',name:'B1',phone:'0103',active:true,branch_id:'b1'}],
    customers:[{id:'cu1',phone:'01012345678',name:'Ali',pass_hash:'x',points:0,order_count:0}], orders:[],
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'s0',item_id:'m1',name:'Single',extra_price:0,active:true}], item_flavors:[],
    offers:[], payment_methods:[{id:'p1',type:'cash',active:true,name:'كاش'},{id:'p2',type:'online',active:true,name:'فودافون كاش'}],
    delivery_areas:[], order_items:[], branch_item_stops:[], points_ledger:[], business_days:[], site_settings:[{id:1,landing:{}}],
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
    if(val.startsWith('lt.')&&!(String(r[col])<decodeURIComponent(val.slice(3))))return false;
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
    if(table==='business_days'){const r={id:'bd'+(DB.business_days.length+1),status:'open',started_at:new Date().toISOString(),...body};DB.business_days.push(r);return [JSON.parse(JSON.stringify(r))];}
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
  if(params.get('order')==='started_at.desc')rows=rows.slice().sort((a,b)=>String(b.started_at||'').localeCompare(String(a.started_at||'')));
  const sel=params.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:SETTINGS},loyalty:{enabled:false}});
lib.customerFromToken=async(req,phone)=>DB.customers.find(c=>c.phone===String(phone||'').replace(/\D/g,''))||null;
lib.customerFromTokenStrict=async()=>null;
lib.allBranchId=async()=>null;
lib.getMenu=async()=>({categories:[{id:'c1',name:'C',icon:'',active:true}],items:[]});
lib.privateUpload=async p=>'/private/'+p;
lib.notifyNewOrder=async o=>{PUSH.push({kind:'new',...o});};
lib.notifyOrderStatus=async(id,status)=>{PUSH.push({kind:'status',id,status});};
const DEPO=require('../api/_deposit');
const orders=require('../api/orders');
const staffApi=require('../api/staff');
const H=id=>({authorization:'Bearer '+lib.issue('staff',id)});
function call(handler,method,url,body,headers){
  const req=Readable.from([JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers=headers||{}; req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
const create=(over={})=>call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',password:'secret123',items:[{id:'m1',qty:16,size_id:'s0'}],...over});   // 16 x 100 = 1600
const DEP={method_id:'p2',amount:500,receipt:PNG};
const ordWrite=()=>WRITES.find(w=>w.table==='orders'&&w.body).body;
const day=n=>new Date(Date.now()-n*86400000).toISOString();


const S=(id,action,body,method)=>call(staffApi,method||'POST','/api/staff?action='+action,body||{},H(id));
const only=()=>DB.orders[DB.orders.length-1];

test('1) the all-branches employee on shift opens EVERY branch for customers (shift has no branch)',async()=>{
  reset(); let r=await create({items:[{id:'m1',qty:2,size_id:'s0'}]});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(r.json.data.status,'new');
  reset(); r=await create({branch_id:'b2',items:[{id:'m1',qty:2,size_id:'s0'}]});
  assert.equal(r.status,200,JSON.stringify(r.json));                                   // another branch too
});
test('2) ...but not while that employee is on a break, or when nobody has a shift',async()=>{
  reset(); DB.shifts[0].break_started_at=new Date().toISOString();
  let r=await create({items:[{id:'m1',qty:2,size_id:'s0'}]}); assert.notEqual(r.status,200); assert.ok(!WRITES.some(w=>w.table==='orders'));
  reset(); DB.shifts=[]; r=await create({items:[{id:'m1',qty:2,size_id:'s0'}]}); assert.notEqual(r.status,200); assert.ok(!WRITES.some(w=>w.table==='orders'));
});
test('3) new-order push goes to the all-branches employee',async()=>{
  reset(); await create({items:[{id:'m1',qty:2,size_id:'s0'}]});
  assert.ok(PUSH.some(p=>p.kind==='new'),'notifyNewOrder was called');          // (target resolution is unit-tested in all_branches_shift.test.js)
});
test('4) big cash order -> deposit -> waits -> staff approves -> normal order; end-of-day is refused while any order is live',async()=>{
  reset();
  let r=await create(); assert.equal(r.status,409); assert.equal(r.json.need_deposit,true);
  r=await create({deposit:DEP}); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(only().order_status,'awaiting_deposit');
  const id=only().id;
  // day can't be ended while the deposit order waits
  let d=await S('sA','day_end'); assert.equal(d.status,409); assert.match(d.json.error,/أوردر لسه شغّال/);
  // staff (all-branches) approves the deposit
  r=await S('sA','deposit_decide',{id,approved:true}); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(only().order_status,'new');
  d=await S('sA','day_end'); assert.equal(d.status,409,'a NEW order still blocks the end of the day');
  // receive -> deliver
  r=await S('sA','order_status',{id,status:'preparing'}); assert.equal(r.status,200,JSON.stringify(r.json));
  r=await S('sA','order_status',{id,status:'delivered'}); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(only().order_status,'delivered');
});
test('5) end of day by the all-branches employee: locks finished orders, then edit/restore are refused (423), day can be started again',async()=>{
  reset(); await create({items:[{id:'m1',qty:2,size_id:'s0'}]}); const id=only().id;
  await S('sA','order_status',{id,status:'preparing'}); await S('sA','order_status',{id,status:'delivered'});
  let st=await S('sA','day_status',null,'GET'); assert.equal(st.status,200); assert.equal(st.json.data.can_manage,true);
  const d=await S('sA','day_end'); assert.equal(d.status,200,JSON.stringify(d.json)); assert.equal(d.json.summary.orders,1);
  assert.ok(only().locked_at,'order is locked');
  const rs=await S('sA','order_restore',{id}); assert.equal(rs.status,423);
  const ed=await S('sA','order_edit',{id,address:'x'}); assert.equal(ed.status,423);
  assert.equal((await S('sA','day_start')).status,200);
  assert.equal((await S('sA','day_start')).status,409,'a second start while a day is open is refused');
});
testSB('6) a normal branch employee can NOT end/start the day (server refuses) and sees can_manage=false',async()=>{
  reset();
  assert.equal((await S('sB','day_end')).status,403); assert.equal((await S('sB','day_start')).status,403);
  const st=await S('sB','day_status',null,'GET'); assert.equal(st.json.data.can_manage,false);
});
test('7) deposit rejected by the all-branches employee: reason is required, order is cancelled as deposit_rejected, day can then end',async()=>{
  reset(); const r=await create({deposit:DEP}); assert.equal(r.status,200,JSON.stringify(r.json)); const id=only().id;
  let d=await S('sA','deposit_decide',{id,approved:false}); assert.equal(d.status,400,'rejecting without a reason is refused'); assert.equal(only().order_status,'awaiting_deposit');
  d=await S('sA','deposit_decide',{id,approved:false,reason:'التحويل مش واصل'}); assert.equal(d.status,200,JSON.stringify(d.json));
  assert.equal(only().order_status,'cancelled'); assert.equal(only().cancelled_by,'deposit_rejected');
  const e=await S('sA','day_end'); assert.equal(e.status,200,JSON.stringify(e.json)); assert.ok(only().locked_at);
});
