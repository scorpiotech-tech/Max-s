// /api/staff?action=panel_summary — numbers for the floating summary panel: orders and complaints that came in since the work day started.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
let DB;
const hoursAgo=h=>new Date(Date.now()-h*3600e3).toISOString();
function reset(){
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true},{id:'b2',name:'فرع 2',active:true}],
    staff:[{id:'sA',name:'All',phone:'0101',active:true,all_branches:true,branch_id:null}],
    business_days:[{id:'bd1',status:'open',started_at:hoursAgo(1)}],
    orders:[
      {id:'o1',branch_id:'b1',created_at:hoursAgo(0.5),order_status:'new'},
      {id:'o2',branch_id:'b1',created_at:hoursAgo(0.4),order_status:'delivered'},
      {id:'o3',branch_id:'b2',created_at:hoursAgo(0.3),order_status:'cancelled'},          // not counted
      {id:'o4',branch_id:'b2',created_at:hoursAgo(0.3),order_status:'awaiting_deposit'},   // not counted
      {id:'o5',branch_id:'b1',created_at:hoursAgo(3),order_status:'preparing'},            // before the day started
      {id:'o6',branch_id:'b2',created_at:hoursAgo(0.2),order_status:'out_for_delivery'},
    ],
    complaints:[
      {id:'c1',branch_id:'b1',created_at:hoursAgo(0.5),status:'new'},
      {id:'c2',branch_id:'b2',created_at:hoursAgo(0.4),status:'closed'},
      {id:'c3',branch_id:'b1',created_at:hoursAgo(2),status:'in_progress'},                // before the day started
    ],
    site_settings:[{id:1,landing:{}}],
  };
}
function match(r,params){
  for(const [col,val] of params){
    if(['select','order','limit'].includes(col)||!(col in r))continue;
    if(val.startsWith('eq.')&&String(r[col])!==decodeURIComponent(val.slice(3)))return false;
    if(val.startsWith('neq.')&&String(r[col])===decodeURIComponent(val.slice(4)))return false;
    if(val.startsWith('in.(')&&!val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col])))return false;
    if(val.startsWith('not.in.(')&&val.slice(8,-1).split(',').map(decodeURIComponent).includes(String(r[col])))return false;
    if(val.startsWith('gte.')&&!(String(r[col])>=decodeURIComponent(val.slice(4))))return false;
  }
  return true;
}
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0], params=new URLSearchParams(String(q).split('?')[1]||'');
  if(table==='business_days'&&DB.__noDays)throw Object.assign(new Error('relation "business_days" does not exist'),{status:404});
  let rows=(DB[table]||[]).filter(r=>match(r,params));
  if(params.get('order')==='started_at.desc')rows=rows.slice().sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at)));
  const sel=params.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null};
lib.getState=async()=>({landing:{order_settings:{}},loyalty:{enabled:false}});
lib.allBranchId=async()=>null;
lib.getMenu=async()=>({categories:[],items:[]});
const staffApi=require('../api/staff');
const H=id=>({authorization:'Bearer '+lib.issue('staff',id)});
function call(url){
  const req=Readable.from(['{}']); req.method='GET'; req.url=url; req.headers=H('sA'); req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}};Promise.resolve(staffApi(req,res)).catch(e=>resolve({status:500,json:{error:e.message}}))});
}
test('counts only what came in since the work day started (cancelled / awaiting-deposit orders are left out)',async()=>{
  reset(); const r=await call('/api/staff?action=panel_summary');
  assert.equal(r.status,200); const d=r.json.data;
  assert.equal(d.ready,true); assert.equal(d.open,true);
  assert.equal(d.orders_today,3);          // o1, o2, o6
  assert.equal(d.complaints_today,2);      // c1, c2
});
test('the branch picked at the top narrows both numbers',async()=>{
  reset(); const d=(await call('/api/staff?action=panel_summary&branch=b1')).json.data;
  assert.equal(d.orders_today,2); assert.equal(d.complaints_today,1);
});
test('no open work day -> nothing to count',async()=>{
  reset(); DB.business_days[0].status='closed';
  assert.deepEqual((await call('/api/staff?action=panel_summary')).json.data,{ready:true,open:false});
});
test('before the business_days SQL was run -> ready:false, nothing breaks',async()=>{
  reset(); DB.__noDays=true;
  const r=await call('/api/staff?action=panel_summary'); assert.equal(r.status,200);
  assert.deepEqual(r.json.data,{ready:false,open:false});
});
test('a request without a staff token is refused',async()=>{
  reset(); const req=Readable.from(['{}']); req.method='GET'; req.url='/api/staff?action=panel_summary'; req.headers={}; req.socket={remoteAddress:'9.9.9.9'};
  const r=await new Promise(resolve=>{const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode})}};Promise.resolve(staffApi(req,res)).catch(()=>resolve({status:500}))});
  assert.ok(r.status===401||r.status===403,'got '+r.status);
});
