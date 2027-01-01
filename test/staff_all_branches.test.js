// "موظف على كل الفروع": staff.all_branches flag (+ old "branch named كل الفروع" trick) — sees every branch, can narrow to one with ?branch=, stops need a picked branch.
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

testSB('me: flag employee gets all_branches + the real branches list (not the fake one)',async()=>{
  reset(); const r=await call(staff,'GET','/api/staff?action=me',{},H('sA'));
  assert.equal(r.status,200); assert.equal(r.json.staff.all_branches,true); assert.equal(r.json.staff.branch.name,'كل الفروع');
  assert.deepEqual(r.json.staff.branches.map(b=>b.id),['b1','b2']);
  reset(); const b=await call(staff,'GET','/api/staff?action=me',{},H('sB'));
  assert.equal(b.json.staff.all_branches,false); assert.equal(b.json.staff.branch_id,'b1'); assert.deepEqual(b.json.staff.branches,[]);
});
test('old trick (account linked to branch named كل الفروع) still counts as all-branches',async()=>{
  reset(); const r=await call(staff,'GET','/api/staff?action=me',{},H('sH')); assert.equal(r.json.staff.all_branches,true);
});
testSB('orders: no pick = every branch, ?branch=b2 = only b2, branch employee = own branch only',async()=>{
  reset(); let r=await call(staff,'GET','/api/staff?action=orders',{},H('sA')); assert.deepEqual(r.json.data.map(o=>o.id).sort(),['o1','o2']);
  assert.ok(r.json.data.every(o=>o.branch&&o.branch.name),'branch name on every order');
  reset(); r=await call(staff,'GET','/api/staff?action=orders&branch=b2',{},H('sA')); assert.deepEqual(r.json.data.map(o=>o.id),['o2']);
  reset(); r=await call(staff,'GET','/api/staff?action=orders&branch=b2',{},H('sB')); assert.deepEqual(r.json.data.map(o=>o.id),['o1'],'a branch employee can NOT widen/switch the branch');
  reset(); r=await call(staff,'GET','/api/staff?action=orders&branch=nope',{},H('sA')); assert.deepEqual(r.json.data.map(o=>o.id).sort(),['o1','o2'],'unknown branch id is ignored');
});
test('complaints: all vs picked branch, with the branch name',async()=>{
  reset(); let r=await call(staff,'GET','/api/staff?action=complaints',{},H('sA')); assert.equal(r.json.data.length,2); assert.deepEqual(r.json.data.map(c=>c.branch_name).sort(),['فرع 1','فرع 2']);
  reset(); r=await call(staff,'GET','/api/staff?action=complaints&branch=b1',{},H('sA')); assert.deepEqual(r.json.data.map(c=>c.id),['c1']);
});
test('stops need a picked branch for the all-branches employee, then act on THAT branch only',async()=>{
  reset(); let r=await call(staff,'GET','/api/staff?action=stops_list',{},H('sA')); assert.equal(r.status,400); assert.match(r.json.error,/اختار الفرع/);
  reset(); r=await call(staff,'GET','/api/staff?action=stops_list&branch=b2',{},H('sA')); assert.equal(r.status,200); assert.equal(r.json.branch_id,'b2');
  // area stop: area of b1 while b2 is picked is refused; area of the picked branch works
  reset(); r=await call(staff,'POST','/api/staff?action=stops_set&branch=b2',{area_id:'a1',active:false},H('sA')); assert.equal(r.status,403);
  reset(); r=await call(staff,'POST','/api/staff?action=stops_set&branch=b2',{area_id:'a2',active:false},H('sA')); assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(WRITES.some(w=>w.table==='delivery_areas'&&/id=eq.a2/.test(w.q)));
  reset({shifts:[]}); r=await call(staff,'POST','/api/staff?action=stops_set&branch=b2',{area_id:'a2',active:false},H('sA')); assert.equal(r.status,423,'needs an open shift first');
});
testSB('reports: per-branch breakdown when no branch picked, none when one is picked',async()=>{
  reset(); let r=await call(staff,'GET','/api/staff?action=reports',{},H('sA')); assert.equal(r.status,200);
  assert.ok(Array.isArray(r.json.report.by_branch));
  reset(); r=await call(staff,'GET','/api/staff?action=reports&branch=b1',{},H('sA')); assert.equal(r.json.report.by_branch,undefined);
  reset(); r=await call(staff,'GET','/api/staff?action=reports',{},H('sB')); assert.equal(r.json.report.by_branch,undefined);
});
test('end shift: all-branches employee is blocked by an open order in ANY branch; shift starts with no fake branch',async()=>{
  reset({shifts:[{id:'shA',branch_id:null,staff_id:'sA',status:'open',break_started_at:null}]});
  let r=await call(staff,'POST','/api/staff?action=end_shift',{},H('sA')); assert.equal(r.status,409,JSON.stringify(r.json));
  reset({shifts:[]}); r=await call(staff,'POST','/api/staff?action=start_shift',{},H('sA')); assert.equal(r.status,200);
  assert.equal(WRITES.find(w=>w.table==='shifts').body.branch_id,null);
});
