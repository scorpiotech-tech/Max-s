// Call-center "العملاء": general customer data (orders count, spend, last order, branch), filters, export-all, detail, branch scope.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
let DB;
const U1='11111111-1111-1111-1111-111111111111', U2='22222222-2222-2222-2222-222222222222', U3='33333333-3333-3333-3333-333333333333';
function reset(){
  DB={
    callcenter_managers:[{id:'cc1',active:true,branch_id:null,name:'CC',permissions:{customers:true}},{id:'cc2',active:true,branch_id:'b1',name:'B1',permissions:{customers:true}}],
    branches:[{id:'b1',name:'فرع 1'},{id:'b2',name:'فرع 2'}],
    customers:[
      {id:U1,name:'Ali',phone:'01011111111',points:10,order_count:3,created_at:'2026-01-01T10:00:00Z',pass_hash:'x',pass_fail_count:0},
      {id:U2,name:'Mona',phone:'01022222222',points:0,order_count:0,created_at:'2026-02-01T10:00:00Z',pass_hash:null,pass_fail_count:4},
      {id:U3,name:'Omar',phone:'01033333333',points:5,order_count:1,created_at:'2026-03-01T10:00:00Z',pass_hash:null,pass_fail_count:0}],
    orders:[
      {id:'o1',customer_id:U1,branch_id:'b1',total:100,order_status:'delivered',created_at:'2026-05-01T10:00:00Z',order_number:'1'},
      {id:'o2',customer_id:U1,branch_id:'b1',total:200,order_status:'delivered',created_at:'2026-05-03T10:00:00Z',order_number:'2'},
      {id:'o3',customer_id:U1,branch_id:'b2',total:50,order_status:'cancelled',created_at:'2026-05-04T10:00:00Z',order_number:'3'},
      {id:'o4',customer_id:U1,branch_id:'b1',total:150,order_status:'delivered',created_at:'2026-05-05T10:00:00Z',order_number:'4'},
      {id:'o5',customer_id:U3,branch_id:'b2',total:80,order_status:'delivered',created_at:'2026-05-02T10:00:00Z',order_number:'5'}],
  };
}
function match(rows,params){return rows.filter(r=>{for(const [c,v] of params){ if(['select','order','limit','offset'].includes(c))continue; if(v.startsWith('eq.')&&String(r[c])!==decodeURIComponent(v.slice(3)))return false; if(v==='not.is.null'&&r[c]==null)return false; } return true;});}
lib.sb=async(q)=>{q=String(q);const table=q.split('?')[0],params=new URLSearchParams(q.split('?')[1]||'');let rows=match(DB[table]||[],params);const o=params.get('order');if(o==='created_at.desc')rows=rows.slice().sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));return JSON.parse(JSON.stringify(rows));};
const callcenter=require('../api/callcenter');
const auth=id=>({authorization:'Bearer '+lib.issue('callcenter',id)});
function call(url,id){ const req=Readable.from([JSON.stringify({})]); req.method='GET'; req.url=url; req.headers=auth(id||'cc1'); req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}};Promise.resolve(callcenter(req,res)).catch(e=>resolve({status:500,json:{error:e.message}}));}); }

test('customers: orders, spend (cancelled not counted), last order, main branch, stats',async()=>{
  reset(); const r=await call('/api/callcenter?action=customers'); assert.equal(r.status,200);
  const ali=r.json.data.find(c=>c.id===U1);
  assert.equal(ali.orders_done,3); assert.equal(ali.cancelled_count,1); assert.equal(ali.total_spent,450); assert.equal(ali.avg_order,150);
  assert.equal(ali.last_order_at,'2026-05-05T10:00:00Z'); assert.equal(ali.main_branch,'فرع 1'); assert.equal(ali.has_password,true); assert.equal(ali.pass_hash,undefined);
  const st=r.json.stats; assert.equal(st.total,3); assert.equal(st.ordered,2); assert.equal(st.repeat,1); assert.equal(st.never_ordered,1); assert.equal(st.total_spent,530);
});
test('customers: filters, sort and export-all',async()=>{
  reset();
  assert.deepEqual((await call('/api/callcenter?action=customers&filter=noorders')).json.data.map(c=>c.id),[U2]);
  assert.deepEqual((await call('/api/callcenter?action=customers&filter=repeat')).json.data.map(c=>c.id),[U1]);
  assert.deepEqual((await call('/api/callcenter?action=customers&filter=failed')).json.data.map(c=>c.id),[U2]);
  assert.equal((await call('/api/callcenter?action=customers&sort=spent')).json.data[0].id,U1);
  const all=await call('/api/callcenter?action=customers&all=1&q=0102'); assert.equal(all.json.data.length,1);
});
test('customer_detail: last orders with branch names; bad id rejected',async()=>{
  reset(); const r=await call('/api/callcenter?action=customer_detail&id='+U1); assert.equal(r.status,200);
  assert.equal(r.json.data.orders.length,4); assert.equal(r.json.data.orders[0].order_number,'4'); assert.equal(r.json.data.orders[0].branch_name,'فرع 1'); assert.equal(r.json.data.pass_hash,undefined);
  assert.equal((await call('/api/callcenter?action=customer_detail&id=x')).status,400);
});
test('customers: a branch-bound manager only sees customers who ordered from his branch, with his branch numbers only',async()=>{
  reset(); const r=await call('/api/callcenter?action=customers','cc2');
  assert.deepEqual(r.json.data.map(c=>c.id).sort(),[U1]);
  assert.equal(r.json.data[0].total_spent,450); assert.equal(r.json.data[0].main_branch,'فرع 1');
});
test('customers UI: data tab + passwords tab + Excel export are wired',()=>{
  const js=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','public/call-center/js/07-staff-more.js'),'utf8');
  assert.match(js,/custExport/); assert.match(js,/tab\('pass','/); assert.match(js,/tab\('data','/); assert.match(js,/MaxsXlsx\.download\('maxs-customers-/); assert.doesNotMatch(js,/text\/csv/);
});
