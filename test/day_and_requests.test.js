// (1) Customer requests that really change the order once accepted (item / offer / area).  (2) Business day: end day locks finished orders.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const lib=require('../api/_lib');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

let DB, WRITES, N;
function reset(){
  WRITES=[]; N=0;
  DB={
    orders:[
      {id:'o1',order_number:'Order 7',branch_id:'b1',order_type:'delivery',area_id:'a1',order_status:'preparing',subtotal:100,delivery_fee:20,discount:0,total:120,notes:'',payment_status:'confirmed_cash',payment_method_id:'pCash',locked_at:null,customer_id:'c1'},
      {id:'o2',branch_id:'b1',order_type:'delivery',order_status:'delivered',total:90,locked_at:null},
      {id:'o3',branch_id:'b1',order_type:'delivery',order_status:'cancelled',total:50,locked_at:null},
    ],
    order_items:[{id:'l1',order_id:'o1',item_id:'m1',name_snapshot:'Burger',price_snapshot:50,qty:2,total:100}],
    payment_methods:[{id:'pCash',type:'cash'}],
    menu_items:[{id:'m2',name:'Fries',price:30,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    delivery_areas:[{id:'a1',name:'Old',fee:20,active:true,branch_id:'b1'},{id:'a2',name:'Far',fee:35,active:true,branch_id:'b1'}],
    order_requests:[], business_days:[], __noDayTable:false,
  };
}
function match(rows,params){
  return rows.filter(r=>{
    for(const [col,val] of params){
      if(['select','order','limit'].includes(col))continue;
      if(!(col in r)&&!/^is\.null|^not\.is\.null/.test(val))continue;
      if(val.startsWith('eq.')){ if(String(r[col])!==decodeURIComponent(val.slice(3)))return false; }
      else if(val.startsWith('in.(')){ if(!val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col])))return false; }
      else if(val==='is.null'){ if(r[col]!=null)return false; }
      else if(val==='not.is.null'){ if(r[col]==null)return false; }
    }
    return true;
  });
}
lib.sb=async(q,o)=>{
  q=String(q); const table=q.split('?')[0], params=new URLSearchParams(q.split('?')[1]||'');
  if(DB.__noDayTable&&(table==='business_days'||/locked_at|business_day_id/.test(q)))throw Object.assign(new Error('relation does not exist 42P01'),{status:404});
  const method=(o&&o.method)||'GET', rep=/return=representation/.test((o&&o.headers&&o.headers.Prefer)||'');
  if(method==='GET'){
    let rows=match(DB[table]||[],params);
    if(params.get('order')==='started_at.desc')rows=rows.slice().sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at)));
    return JSON.parse(JSON.stringify(rows));
  }
  const body=o.body?JSON.parse(o.body):null;
  if(method==='POST'){
    const made=[].concat(body).map(x=>({id:table[0]+(++N),...(table==='business_days'?{status:'open',started_at:new Date(Date.now()+N).toISOString()}:{}),...x}));
    (DB[table]=DB[table]||[]).push(...made); WRITES.push({table,body}); return rep?made:null;
  }
  if(method==='PATCH'){
    const rows=match(DB[table]||[],params); rows.forEach(r=>Object.assign(r,body)); WRITES.push({table,patch:body,n:rows.length});
    return rep?JSON.parse(JSON.stringify(rows)):null;
  }
  if(method==='DELETE'){ DB[table]=(DB[table]||[]).filter(x=>!match([x],params).length); return null; }
  return null;
};
const {buildItemsRequest,buildAreaRequest,updateRequest}=require('../api/_orderrequest');
const DAY=require('../api/_dayclose');
const ACTOR={kind:'staff',name:'Sara'};
const req=(over)=>({id:'r1',order_id:'o1',branch_id:'b1',status:'new',kind:'items',payload:{items:[{id:'m2',kind:'menu',qty:2}]},...(over||{})});

test('items request: the price comes from the database (never from the browser) and the preview shows the new total',async()=>{
  reset();
  const b=await buildItemsRequest(DB.orders[0],[{id:'m2',kind:'menu',qty:2,price:1,total:1}]);
  assert.equal(b.err,undefined); assert.equal(b.preview.add_total,60); assert.equal(b.preview.new_total,180); assert.equal(b.preview.old_total,120);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(b.payload.items[0]))).sort(),['id','kind','qty']);       // no price travels in the payload
});
test('items request: customer can only ADD (a line_id entry is ignored, empty = error)',async()=>{
  reset();
  const b=await buildItemsRequest(DB.orders[0],[{line_id:'l1',qty:0}]);
  assert.ok(b.err); assert.equal(b.err[0],400);
});
test('accepting an items request really adds the item and changes the total; the second accept is refused',async()=>{
  reset(); DB.order_requests.push(req());
  const r=await updateRequest(req(),'accepted',ACTOR);
  assert.equal(r.ok,true); assert.equal(r.total,180);
  assert.equal(DB.orders[0].subtotal,160); assert.equal(DB.orders[0].total,180);
  assert.ok(DB.order_items.some(i=>i.name_snapshot==='Fries'&&i.qty===2));
  assert.equal(DB.order_requests[0].status,'accepted');
  const again=await updateRequest(req({status:'new'}),'accepted',ACTOR);          // someone else still holding the stale row
  assert.ok(again.err); assert.equal(again.err[0],409);
  assert.equal(DB.order_items.filter(i=>i.name_snapshot==='Fries').length,1);      // applied once only
});
test('declining changes nothing on the order',async()=>{
  reset(); DB.order_requests.push(req());
  const r=await updateRequest(req(),'declined',ACTOR);
  assert.equal(r.ok,true); assert.equal(DB.orders[0].total,120); assert.equal(DB.order_items.length,1); assert.equal(DB.order_requests[0].status,'declined');
});
test('accept fails (order already delivered) -> the request goes back to new, nothing is written to the order',async()=>{
  reset(); DB.orders[0].order_status='delivered'; DB.order_requests.push(req());
  const r=await updateRequest(req(),'accepted',ACTOR);
  assert.ok(r.err); assert.equal(DB.order_requests[0].status,'new'); assert.equal(DB.orders[0].total,120);
});
test('area request: fee and total are recomputed from the new area when accepted',async()=>{
  reset();
  const b=await buildAreaRequest(DB.orders[0],'a2','Street 5');
  assert.equal(b.preview.new_fee,35); assert.equal(b.preview.new_total,135);
  DB.order_requests.push({id:'r2',order_id:'o1',status:'new',kind:'area',payload:b.payload,preview:b.preview});
  const r=await updateRequest({id:'r2',order_id:'o1',branch_id:'b1',status:'new',kind:'area',payload:b.payload},'accepted',ACTOR);
  assert.equal(r.ok,true); assert.equal(DB.orders[0].area_id,'a2'); assert.equal(DB.orders[0].delivery_fee,35); assert.equal(DB.orders[0].total,135); assert.equal(DB.orders[0].address,'Street 5');
});
test('area request: same area / pickup / online-paid are refused',async()=>{
  reset();
  assert.ok((await buildAreaRequest(DB.orders[0],'a1')).err);
  assert.ok((await buildAreaRequest({...DB.orders[0],order_type:'pickup'},'a2')).err);
  DB.payment_methods.push({id:'pOn',type:'online'});
  assert.ok((await buildAreaRequest({...DB.orders[0],payment_method_id:'pOn'},'a2')).err);
});
test('text request keeps the old behaviour (status only, order untouched)',async()=>{
  reset(); DB.order_requests.push({id:'r3',order_id:'o1',status:'new',kind:'text'});
  const r=await updateRequest({id:'r3',order_id:'o1',branch_id:'b1',status:'new',kind:'text'},'accepted',ACTOR);
  assert.equal(r.ok,true); assert.equal(DB.orders[0].total,120); assert.equal(DB.order_requests[0].status,'accepted');
});

test('end day: refused while an order is still live; the message lists it',async()=>{
  reset(); await DAY.startDay('Admin'); DB.business_days[0].started_at=new Date(Date.now()-36*3600e3).toISOString();
  const r=await DAY.endDay('Admin');
  assert.ok(r.err); assert.equal(r.err[0],409); assert.match(r.err[1],/#7/);
  assert.equal(DB.orders[1].locked_at,null);
});
test('end day: finished orders get locked, the day closes, a locked order is refused (423), a new day can start',async()=>{
  reset(); DB.orders[0].order_status='delivered'; await DAY.startDay('Admin'); DB.business_days[0].started_at=new Date(Date.now()-36*3600e3).toISOString();
  const r=await DAY.endDay('Admin');
  assert.equal(r.ok,true); assert.equal(r.summary.orders,3); assert.equal(r.summary.cancelled,1);
  assert.ok(DB.orders.every(o=>o.locked_at)); assert.equal(DB.business_days[0].status,'closed');
  assert.deepEqual((await DAY.lockErr('o2')).slice(0,1),[423]);
  const again=await DAY.endDay('Admin');                                            // nothing open: it just opens + closes an empty day, never double-locks
  assert.equal(again.ok,true); assert.equal(again.summary.orders,0);
  const s=await DAY.startDay('Admin'); assert.equal(s.ok,true);
  assert.equal((await DAY.startDay('Admin')).err[0],409);                           // only one open day
});
test('before the SQL is run nothing breaks: no lock, the day buttons answer with a clear message',async()=>{
  reset(); DB.__noDayTable=true;
  assert.equal(await DAY.lockErr('o1'),null);
  const s=await DAY.status(); assert.equal(s.ready,false);
  assert.match((await DAY.endDay('A')).err[1],/2026-10-20_requests_and_business_day\.sql/);
});

test('every order-changing action refuses a locked order; day buttons are for the all-branches call-center account only',()=>{
  const cc=read('api/callcenter.js'), st=read('api/staff.js');
  for(const a of ['order_status','order_cancel','order_edit','order_restore']){
    const i=cc.indexOf(`if(action==='${a}'`); const j=cc.indexOf("\n  if(action==='",i+10);
    assert.match(cc.slice(i,j),/lockErr\(b\.id\)/,'call center '+a);
  }
  for(const a of ['order_edit','order_restore']){ const i=st.indexOf(`if(action==='${a}'`); assert.match(st.slice(i,i+500),/lockErr\(b\.id\)/,'staff '+a); }
  assert.match(st,/lockErr\(b\.id\)[^]{0,260}if\(status==='preparing'\)\{const why=await receiveGate/);   // staff order_status (incl. cancel / عدم الاستلام)
  const d=cc.slice(cc.indexOf("action==='day_end'"),cc.indexOf("if(action==='requests'"));
  assert.match(d,/if\(manager\.branch_id\)return fail\(res,403/);
});
test('customer request endpoint: only the owner (strict token), only new/preparing, choice is validated server-side, kind falls back to plain text if the SQL is missing',()=>{
  const o=read('api/orders.js');
  const i=o.indexOf("action==='edit_request'"); const body=o.slice(i,i+6000);
  assert.match(body,/customerFromTokenStrict/); assert.match(body,/EDITABLE_BY_CUSTOMER/); assert.match(body,/buildItemsRequest/); assert.match(body,/buildAreaRequest/);
  assert.match(body,/catch\(e2\)/);
});
