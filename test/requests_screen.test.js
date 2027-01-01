// تزويدات العميل: الموظف يشوف فرعه بس، يرد، والفرع التاني مينفعش. (نفس هارنس staff_all_branches)
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {testSB}=require('./_single_branch');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');

let DB, WRITES, QUERIES;
function reset(over){
  WRITES=[]; QUERIES=[];
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true,hours:[]},{id:'b2',name:'فرع 2',active:true,hours:[]},{id:'ball',name:'كل الفروع',active:true,hours:[]}],
    shifts:[{id:'sh1',branch_id:'b1',staff_id:'sA',status:'open',break_started_at:null}],
    orders:[
      {id:'o1',branch_id:'b1',order_status:'new',total:100,created_at:new Date().toISOString(),branches:{name:'فرع 1'}},
      {id:'o2',branch_id:'b2',order_status:'new',total:50,created_at:new Date().toISOString(),branches:{name:'فرع 2'}}],
    complaints:[{id:'c1',branch_id:'b1',status:'new',created_at:new Date().toISOString()},{id:'c2',branch_id:'b2',status:'new',created_at:new Date().toISOString()}],
    staff:[{id:'sA',name:'All',phone:'0101',active:true,all_branches:true,branch_id:null},
           {id:'sH',name:'Hack',phone:'0102',active:true,branch_id:'ball'},
           {id:'sB',name:'B1',phone:'0103',active:true,branch_id:'b1'}],
    delivery_areas:[{id:'a1',branch_id:'b1',name:'x',active:true},{id:'a2',branch_id:'b2',name:'y',active:true}],
    order_items:[], payment_methods:[], google_reviews:[], site_settings:[{id:1,landing:{}}], offers:[], branch_offer_stops:[],
    ...(over||{})};
}
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0];
  QUERIES.push(String(q));
  if(o&&o.method==='POST'){WRITES.push({table,body:JSON.parse(o.body)});return [{id:'new',...JSON.parse(o.body)}]}
  if(o&&o.method==='PATCH'){WRITES.push({table,patch:JSON.parse(o.body),q:String(q)});return [{}]}
  if(o&&o.method==='DELETE'){WRITES.push({table,deleted:String(q)});return []}
  const params=new URLSearchParams(String(q).split('?')[1]||''); let rows=DB[table]||[];
  for(const [col,val] of params){ if(['select','order','limit','offset'].includes(col))continue;
    rows=rows.filter(r=>{ if(!(col in r))return true; if(val==='is.null')return r[col]==null; if(val.startsWith('eq.'))return String(r[col])===decodeURIComponent(val.slice(3)); if(val.startsWith('in.('))return val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col])); return true; }); }
  return JSON.parse(JSON.stringify(rows));
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null};
lib.getState=async()=>({landing:{order_settings:{mode:'manual',manualOpen:true}}});
lib.allBranchId=async()=>'ball';
lib.getMenu=async()=>({categories:[{id:'c1',name:'C',icon:'',active:true}],items:[{id:'m1',category_id:'c1',name:'Burger',active:true,stoppedIn:[],spice:'none',flavors:[],spiceStops:{normal:[],hot:[]}}]});
const staff=require('../api/staff');
function call(handler,method,url,body,headers){
  const req=Readable.from([JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers=headers||{}; req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})) });
}
const H=id=>({authorization:'Bearer '+lib.issue('staff',id)});


function seed(){
  reset({shifts:[{id:'shB',branch_id:'b1',staff_id:'sB',status:'open',break_started_at:null}],order_requests:[
    {id:1,order_id:'o1',branch_id:'b1',text:'زوّد بيبسي',status:'new',created_at:new Date().toISOString()},
    {id:2,order_id:'o2',branch_id:'b2',text:'من غير بصل',status:'new',created_at:new Date().toISOString()}]});
}
testSB('requests: a branch employee sees only his branch requests',async()=>{
  seed(); const r=await call(staff,'GET','/api/staff?action=requests',{},H('sB'));
  assert.equal(r.status,200);
  assert.ok(QUERIES.some(q=>q.startsWith('order_requests?')&&q.includes('branch_id=eq.b1')));
  assert.ok(!QUERIES.some(q=>q.startsWith('order_requests?')&&q.includes('b2')));
});
testSB('request_update: answers a request of his own branch (shift is open) and refuses another branch',async()=>{
  seed();
  let r=await call(staff,'POST','/api/staff?action=request_update',{id:1,status:'accepted'},H('sB'));
  assert.equal(r.status,200,JSON.stringify(r.json));
  const w=WRITES.find(x=>x.table==='order_requests'&&x.patch); assert.equal(w.patch.status,'accepted'); assert.ok(w.patch.handled_at);
  WRITES.length=0;
  r=await call(staff,'POST','/api/staff?action=request_update',{id:2,status:'accepted'},H('sB'));   // request of branch b2
  assert.equal(r.status,403); assert.equal(WRITES.filter(x=>x.table==='order_requests').length,0);
  r=await call(staff,'POST','/api/staff?action=request_update',{id:1,status:'hack'},H('sB'));         // status not in the allowed list
  assert.equal(r.status,400);
});
test('request_update needs an open shift (same as every other change)',async()=>{
  seed(); DB.shifts=[];
  const r=await call(staff,'POST','/api/staff?action=request_update',{id:1,status:'accepted'},H('sB'));
  assert.notEqual(r.status,200); assert.equal(WRITES.filter(x=>x.table==='order_requests').length,0);
});
