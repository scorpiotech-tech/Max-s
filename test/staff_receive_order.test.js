process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');
let DB, PATCHES;
const T=(m)=>new Date(Date.parse('2026-10-09T10:00:00Z')+m*60000).toISOString();
function reset(){
  PATCHES=[];
  DB={staff:[{id:'u1',name:'Ali',phone:'0100',branch_id:'b1',role:'staff',active:true}],
      shifts:[{id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:T(-60),break_started_at:null}],
      branches:[{id:'b1',name:'الخليفة'},{id:'b2',name:'المعادي'}],
      orders:[]};
}
const ord=(id,num,branch,min,extra={})=>({id,order_number:num,branch_id:branch,order_status:'new',created_at:T(min),business_date:'2026-10-09',is_scheduled:false,payment_status:'pending',...extra});
lib.sb=async(q,o)=>{
  const [table,qs]=String(q).split('?'); const params=new URLSearchParams(qs||'');
  if(o&&o.method==='PATCH'){ const id=decodeURIComponent((params.get('id')||'').slice(3)); const b=JSON.parse(o.body); (DB[table]||[]).forEach(r=>{ if(r.id===id)Object.assign(r,b); }); PATCHES.push({table,id,b}); return []; }
  if(o&&o.method) return [];
  let rows=(DB[table]||[]).slice();
  for(const [c,v] of params){
    if(c==='select'||c==='limit')continue;
    if(c==='order'){ const [col,dir]=v.split('.'); rows.sort((a,b)=>String(a[col]).localeCompare(String(b[col]))*(dir==='desc'?-1:1)); continue; }
    if(c==='or'){ if(v.startsWith('(is_scheduled.is.null'))rows=rows.filter(r=>!r.is_scheduled); continue; }
    if(v.startsWith('eq.')){ const x=decodeURIComponent(v.slice(3)); rows=rows.filter(r=>String(r[c])===x); }
    else if(v.startsWith('lt.')){ const x=decodeURIComponent(v.slice(3)); rows=rows.filter(r=>String(r[c])<x); }
    else if(v.startsWith('gte.')){ const x=decodeURIComponent(v.slice(4)); rows=rows.filter(r=>String(r[c])>=x); }
    else if(v.startsWith('in.(')){ const xs=v.slice(4,-1).split(',').map(decodeURIComponent); rows=rows.filter(r=>xs.includes(String(r[c]))); }
  }
  return rows;
};
const staffHandler=require('../api/staff');
function call(action,body={},staffId='u1'){
  return new Promise(resolve=>{
    const handlers={};
    const req={url:'/api/staff?action='+action,method:'POST',headers:{authorization:'Bearer '+lib.issue('staff',staffId)},on:(e,f)=>{handlers[e]=f; if(e==='end'){setImmediate(()=>{handlers.data&&handlers.data(JSON.stringify(body));f()})}}};
    const res={statusCode:200,setHeader(){},end(t){resolve({status:this.statusCode,body:t?JSON.parse(t):{}})}};
    staffHandler(req,res);
  });
}
const confirm=id=>call('order_confirm',{id,status:'preparing'});
const status=(o,id)=>(DB.orders.find(x=>x.id===id)||{}).order_status;

test('orders must be received in order: #02 is refused while #01 is still waiting, and the message names #01',async()=>{
  reset(); DB.orders=[ord('o1','Order 01','b1',0),ord('o2','Order 02','b1',5),ord('o3','Order 03','b1',9)];
  let r=await confirm('o2'); assert.equal(r.status,409); assert.match(r.body.error,/#01/); assert.equal(status(0,'o2'),'new');
  r=await confirm('o3'); assert.equal(r.status,409); assert.match(r.body.error,/#01/,'names the OLDEST waiting order');
  r=await confirm('o1'); assert.equal(r.status,200,JSON.stringify(r.body)); assert.equal(status(0,'o1'),'preparing');
  r=await confirm('o3'); assert.equal(r.status,409); assert.match(r.body.error,/#02/);
  r=await confirm('o2'); assert.equal(r.status,200); r=await confirm('o3'); assert.equal(r.status,200);
});
test('only the same branch counts; other branches never block',async()=>{
  reset(); DB.orders=[ord('x1','Order 01','b2',0),ord('o1','Order 01','b1',2),ord('o2','Order 02','b1',4)];
  const r=await confirm('o1'); assert.equal(r.status,200,JSON.stringify(r.body));
});
test('scheduled orders are outside the sequence (neither blocked nor blocking)',async()=>{
  reset(); DB.orders=[ord('s1','Order 001','b1',0,{is_scheduled:true}),ord('o1','Order 01','b1',3)];
  let r=await confirm('o1'); assert.equal(r.status,200,JSON.stringify(r.body));
  reset(); DB.orders=[ord('o1','Order 01','b1',0),ord('s1','Order 001','b1',3,{is_scheduled:true})];
  r=await confirm('s1'); assert.equal(r.status,200,JSON.stringify(r.body));
});
test('orders waiting for a payment-receipt review or rejected do not block the next one; cancelled/received ones do not either',async()=>{
  reset(); DB.orders=[ord('p1','Order 01','b1',0,{payment_status:'pending_review'}),ord('p2','Order 02','b1',1,{payment_status:'rejected'}),ord('c1','Order 03','b1',2,{order_status:'cancelled'}),ord('d1','Order 04','b1',3,{order_status:'preparing'}),ord('o1','Order 05','b1',4)];
  const r=await confirm('o1'); assert.equal(r.status,200,JSON.stringify(r.body));
});
test('yesterday\'s forgotten orders do not block today',async()=>{
  reset(); DB.orders=[ord('old','Order 09','b1',-60*24,{business_date:'2026-10-08'}),ord('o1','Order 01','b1',0)];
  const r=await confirm('o1'); assert.equal(r.status,200,JSON.stringify(r.body));
});
test('only the "receive" step is ordered: later steps and an order already being prepared are not blocked',async()=>{
  reset(); DB.orders=[ord('o1','Order 01','b1',0),ord('o2','Order 02','b1',2,{order_status:'preparing'})];
  let r=await confirm('o2'); assert.equal(r.status,200,'already preparing: pressing again is not blocked');
  r=await call('order_status',{id:'o2',status:'out_for_delivery'}); assert.equal(r.status,200,JSON.stringify(r.body));
  r=await call('order_status',{id:'o2',status:'delivered'}); assert.equal(r.status,200,JSON.stringify(r.body));
});
