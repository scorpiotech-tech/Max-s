// After "إنهاء اليوم" the whole system is closed (staff can't start a shift or change anything, customers can't order) until "بداية يوم عمل".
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
    if(table==='shifts'){const r={id:'sh'+(DB.shifts.length+1),started_at:new Date().toISOString(),break_started_at:null,...body};DB.shifts.push(r);return [JSON.parse(JSON.stringify(r))];}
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

const landing=require('../api/landing');
const ccApi=require('../api/callcenter');
test('A) before any day was ever ended nothing is blocked (fresh system)',async()=>{
  reset(); assert.equal((await S('sB','start_shift')).status,200);
  assert.equal((await create({items:[{id:'m1',qty:2,size_id:'s0'}]})).status,200);
});
test('B) after end of day: staff cannot start a shift, take a break, or change an order; ending an open shift still works',async()=>{
  reset(); assert.equal((await S('sA','day_end')).status,200);
  DB.shifts.push({id:'shB',branch_id:'b1',staff_id:'sB',status:'open',break_started_at:null,started_at:new Date().toISOString()});
  DB.shifts=DB.shifts.filter(x=>x.id!=='shB');                 // sB has no shift now
  let r=await S('sB','start_shift'); assert.equal(r.status,423); assert.match(r.json.error,/اليوم مقفول/);
  assert.ok(!DB.shifts.some(x=>x.staff_id==='sB'),'no shift row was created');
  DB.shifts.push({id:'shB',branch_id:'b1',staff_id:'sB',status:'open',break_started_at:null,started_at:new Date().toISOString()});
  r=await S('sB','break_start'); assert.equal(r.status,423);
  r=await S('sB','order_status',{id:'x',status:'preparing'}); assert.equal(r.status,423);
  r=await S('sB','stops_set',{}); assert.equal(r.status,423);
  r=await S('sB','end_shift'); assert.equal(r.status,200,JSON.stringify(r.json));    // wrapping up is allowed
});
test('C) after end of day customers cannot order and the menu shows every branch closed; start of day opens everything again',async()=>{
  reset(); assert.equal((await S('sA','day_end')).status,200);
  const r=await create({items:[{id:'m1',qty:2,size_id:'s0'}]}); assert.equal(r.status,423); assert.equal(DB.orders.length,0);
  assert.equal((await S('sA','day_start')).status,200);
  assert.equal((await S('sB','start_shift')).status,200);
  assert.equal((await create({items:[{id:'m1',qty:2,size_id:'s0'}]})).status,200);
});
test('D) call center: order changes are refused while the day is closed (menu / settings are not blocked any more), and day_start works',async()=>{
  reset(); DB.callcenter_managers=[{id:'cm1',name:'CC',phone:'0100',active:true,branch_id:null,permissions:{orders:true,menu:true,menu_toggle:true,orders_cancel:true}}];
  assert.equal((await S('sA','day_end')).status,200);
  const CC={authorization:'Bearer '+lib.issue('callcenter','cm1')};
  let r=await call(ccApi,'POST','/api/callcenter?action=order_status',{id:'x',status:'preparing'},CC); assert.equal(r.status,423); assert.match(r.json.error,/اليوم مقفول/);
  r=await call(ccApi,'POST','/api/callcenter?action=menu_item_toggle',{id:'m1',active:false},CC); assert.notEqual(r.status,423,'menu edits are allowed after end of day (PATCH_NOTES_UNIFIED_STAFF_DAY_2026-10-13)');
  r=await call(ccApi,'POST','/api/callcenter?action=day_start',{},CC); assert.equal(r.status,200,JSON.stringify(r.json));
  r=await call(ccApi,'POST','/api/callcenter?action=order_status',{id:'nope',status:'preparing'},CC); assert.notEqual(r.status,423);
});
