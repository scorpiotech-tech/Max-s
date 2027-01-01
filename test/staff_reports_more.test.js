// Staff reports: deposits / who cancelled / customer requests for the employee's branch + the employee's OWN numbers.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {testSB}=require('./_single_branch');
const lib=require('../api/_lib');
let DB;
// The orders are 30-60 minutes old and must fall in TODAY's Cairo business day, so the clock is pinned to the middle of the day
// (the test used to fail when run in the first hour after midnight Cairo time). Date is mocked inside the test; `at` reads the mocked clock.
const at=m=>new Date(Date.now()-m*60000).toISOString();
const cairoMidday=()=>{ const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).split('-').map(Number); return Date.UTC(p[0],p[1]-1,p[2],12,0,0); };
function reset(){
  DB={staff:[{id:'u1',name:'Ali',phone:'0100',branch_id:'b1',role:'staff',active:true},{id:'u2',name:'Sara',phone:'0101',branch_id:'b1',role:'staff',active:true}],
    shifts:[{id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:at(120),break_started_at:null}],
    branches:[{id:'b1',name:'الخليفة'},{id:'b2',name:'المعادي'}], payment_methods:[], complaints:[], order_items:[],
    orders:[
      {id:'o1',order_number:'1',branch_id:'b1',total:100,order_status:'delivered',handled_by:'u1',created_at:at(60),preparing_started_at:at(55),deposit_status:'approved',deposit_amount:50},
      {id:'o2',order_number:'2',branch_id:'b1',total:80,order_status:'delivered',handled_by:'u2',created_at:at(50),preparing_started_at:at(40),deposit_status:'none'},
      {id:'o3',order_number:'3',branch_id:'b1',total:60,order_status:'cancelled',handled_by:'u1',created_at:at(40),cancelled_by:'customer',deposit_status:'pending',deposit_amount:0},
      {id:'o4',order_number:'4',branch_id:'b2',total:500,order_status:'delivered',handled_by:null,created_at:at(30),deposit_status:'rejected'}],
    order_requests:[{id:1,branch_id:'b1',status:'new',created_at:at(20)},{id:2,branch_id:'b2',status:'new',created_at:at(20)}]};
}
lib.sb=async(q)=>{
  const [table,qs]=String(q).split('?'); const params=new URLSearchParams(qs||''); let rows=(DB[table]||[]).slice();
  for(const [c,v] of params){
    if(['select','limit','offset','order'].includes(c))continue;
    if(v.startsWith('eq.')){ const x=decodeURIComponent(v.slice(3)); rows=rows.filter(r=>String(r[c])===x); }
    else if(v.startsWith('gte.')){ const x=decodeURIComponent(v.slice(4)); rows=rows.filter(r=>String(r[c])>=x); }
    else if(v.startsWith('lt.')){ const x=decodeURIComponent(v.slice(3)); rows=rows.filter(r=>String(r[c])<x); }
  }
  return JSON.parse(JSON.stringify(rows));
};
const staffHandler=require('../api/staff');
function get(action,staffId='u1'){
  return new Promise(resolve=>{
    const handlers={};
    const req={url:'/api/staff?action='+action,method:'GET',headers:{authorization:'Bearer '+lib.issue('staff',staffId)},on:(e,f)=>{handlers[e]=f; if(e==='end'){setImmediate(()=>{handlers.end&&0;})}} ,socket:{remoteAddress:'1.1.1.1'}};
    const res={statusCode:200,setHeader(){},end(t){resolve({status:this.statusCode,body:t?JSON.parse(t):{}})}};
    staffHandler(req,res);
  });
}
testSB('staff report: branch-scoped deposits / cancel reasons / requests, and only his own work in "mine"',async(t)=>{
  t.mock.timers.enable({apis:['Date'],now:cairoMidday()});
  reset(); const r=await get('reports'); assert.equal(r.status,200,JSON.stringify(r.body));
  const m=r.body.report.more;
  assert.equal(m.deposit_approved,1); assert.equal(m.deposit_amount,50); assert.equal(m.deposit_pending,1); assert.equal(m.deposit_rejected,0,'other branch not counted');
  assert.equal(m.cancelled_by_customer,1); assert.equal(m.requests,1); assert.equal(m.requests_new,1);
  const me=r.body.report.mine; assert.equal(me.orders,1); assert.equal(me.delivered,1); assert.equal(me.revenue,100); assert.equal(me.cancelled,1); assert.equal(me.avg_accept_min,5);
});
test('staff reports UI: extra cards + own-work card + Excel sheet are wired',()=>{
  const js=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','public/staff/js/05-reports.js'),'utf8');
  assert.match(js,/شغلي أنا/); assert.match(js,/\+stats\+extra\+/); assert.match(js,/name:'شغلي أنا'/);
});
