// Duplicate orders: one request_key per order attempt (menu) -> the server answers a repeat with the SAME order, and the unique index stops a race.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

// ---- tiny fake database ----
let DB,WRITES,SETTINGS,KEYCOL=true,BEFORE_INSERT=null;   // BEFORE_INSERT: runs once right before the next order insert (simulates another server)
function reset(){
  WRITES=[]; KEYCOL=true; SETTINGS={mode:'manual',manualOpen:true,scheduling:{same_day_only:false}};
  DB={branches:[{id:'b1',name:'فرع 1',active:true,hours:[]}],shifts:[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}],
    customers:[{id:'cuA',phone:'01011112222',name:'A',points:0,pass_hash:'scrypt:x'},{id:'cuB',phone:'01033334444',name:'B',points:0,pass_hash:'scrypt:x'}],
    orders:[],menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'s0',item_id:'m1',name:'Single',extra_price:0,active:true}],item_flavors:[],offers:[],
    payment_methods:[{id:'cash',type:'cash',active:true,name:'كاش'}],delivery_areas:[],order_items:[],branch_item_stops:[]};
}
const filt=(rows,params)=>{ for(const [col,val] of params){ if(['select','order','limit'].includes(col))continue;
  rows=rows.filter(r=>{ if(val==='is.null')return r[col]==null; if(val==='not.is.null')return r[col]!=null;
    if(val.startsWith('eq.'))return !(col in r)||String(r[col])===decodeURIComponent(val.slice(3));
    if(val.startsWith('neq.'))return String(r[col])!==decodeURIComponent(val.slice(4));
    if(val.startsWith('gte.'))return !(col in r)||String(r[col])>=decodeURIComponent(val.slice(4));
    if(val.startsWith('in.('))return !(col in r)||val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col]));
    return true; }); } return rows; };
lib.sb=async(q,o)=>{
  q=String(q); const table=q.split('?')[0].replace(/^rpc\//,'rpc:'), params=new URLSearchParams(q.split('?')[1]||'');
  if(o&&o.method==='POST'){
    const body=JSON.parse(o.body); WRITES.push({table,body});
    if(table==='orders'){
      if(BEFORE_INSERT){ const f=BEFORE_INSERT; BEFORE_INSERT=null; f(); }
      if('request_key' in body){
        if(!KEYCOL)throw Object.assign(new Error('Could not find the \'request_key\' column of \'orders\' in the schema cache'),{status:400,data:{code:'PGRST204'}});
        if(DB.orders.some(x=>x.request_key===body.request_key))throw Object.assign(new Error('duplicate key value violates unique constraint "uq_orders_request_key"'),{status:409,data:{code:'23505',message:'duplicate key value violates unique constraint "uq_orders_request_key"'}});
      }
      const row={id:'ord'+(DB.orders.length+1),...body}; DB.orders.push(row); return [row];
    }
    if(table==='customers')return [{id:'cuNew',points:0,order_count:0,...body}];
    return null;
  }
  if(o&&o.method==='PATCH'){ WRITES.push({table,patch:JSON.parse(o.body),q}); return []; }
  if(o&&o.method==='DELETE'){ WRITES.push({table,deleted:q}); return []; }
  if(table.startsWith('rpc:'))return null;
  if(table==='orders'&&q.includes('request_key=')&&!KEYCOL)throw Object.assign(new Error('column orders.request_key does not exist'),{status:400});
  let rows=filt(DB[table]||[],params);
  const lim=Number(params.get('limit')||0); if(lim)rows=rows.slice(0,lim);
  const sel=params.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:SETTINGS},loyalty:{enabled:false}});
lib.customerFromToken=async(req,phone)=>DB.customers.find(c=>c.phone===String(phone||'').replace(/\D/g,''))||null;
lib.customerFromTokenStrict=async()=>null;
const orders=require('../api/orders');
let ipN=0;
function call(body){
  const req=Readable.from([JSON.stringify(body||{})]); req.method='POST'; req.url='/api/orders?action=create'; req.headers={'x-forwarded-for':'9.9.'+(++ipN>>8)+'.'+(ipN&255)}; req.socket={remoteAddress:'1.2.3.4'};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(orders(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
const mk=(over)=>({customer:{phone:'01011112222',name:'A'},branch_id:'b1',order_type:'pickup',payment_method_id:'cash',items:[{id:'m1',qty:2,size_id:'s0'}],request_key:'key-aaaaaaaa-0001',...over});
const orderWrites=()=>WRITES.filter(w=>w.table==='orders'&&w.body);

test('same request_key twice (retry / double tap): ONE order is saved and the second answer is that same order',async()=>{
  reset(); const a=await call(mk()); assert.equal(a.status,200,JSON.stringify(a.json));
  const b=await call(mk()); assert.equal(b.status,200,JSON.stringify(b.json));
  assert.equal(orderWrites().length,1,'only one order row was written'); assert.equal(DB.orders.length,1);
  assert.equal(b.json.data.id,a.json.data.id); assert.equal(b.json.data.order_number,a.json.data.order_number); assert.equal(b.json.data.total,a.json.data.total); assert.equal(b.json.data.duplicate,true);
  assert.equal(a.json.data.duplicate,undefined);
});
test('a different request_key is a different order (two real orders are not merged)',async()=>{
  reset(); const a=await call(mk({request_key:'key-aaaaaaaa-0001'})); const b=await call(mk({request_key:'key-bbbbbbbb-0002'}));
  assert.equal(a.status,200); assert.equal(b.status,200,JSON.stringify(b.json)); assert.notEqual(a.json.data.id,b.json.data.id); assert.equal(DB.orders.length,2);
});
test('no request_key (old page) or a malformed one: the order is saved as before, with no key written',async()=>{
  reset(); let r=await call(mk({request_key:undefined})); assert.equal(r.status,200); assert.ok(!('request_key' in orderWrites()[0].body));
  reset(); r=await call(mk({request_key:'short'})); assert.equal(r.status,200); assert.ok(!('request_key' in orderWrites()[0].body)); 
  reset(); r=await call(mk({request_key:'bad key with spaces!!'})); assert.equal(r.status,200); assert.ok(!('request_key' in orderWrites()[0].body));
});
test('a request_key that belongs to ANOTHER customer never returns his order',async()=>{
  reset(); DB.orders=[{id:'ordX',customer_id:'cuB',order_number:'01',total:999,order_status:'new',payment_status:'pending',request_key:'key-aaaaaaaa-0001'}];
  const r=await call(mk());   // customer A uses B's key
  assert.notEqual(r.json&&r.json.data&&r.json.data.id,'ordX'); assert.ok(!(r.json&&r.json.data&&r.json.data.total===999));
});
test('race: the database rejects the second insert with the same key -> the customer gets the first order, points are not spent twice',async()=>{
  reset(); DB.customers[0].points=100;
  // the first request is saved by "another server" between our early check and our insert
  BEFORE_INSERT=()=>DB.orders.push({id:'ordFirst',customer_id:'cuA',order_number:'01',subtotal:200,delivery_fee:0,discount:0,total:200,order_status:'new',payment_status:'pending',request_key:'key-aaaaaaaa-0001'});
  const r=await call(mk());
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(r.json.data.id,'ordFirst'); assert.equal(r.json.data.duplicate,true); assert.equal(DB.orders.length,1,'no second order');
});
test('the SQL was not run yet: the order is still saved (without the key) instead of failing',async()=>{
  reset(); KEYCOL=false; const r=await call(mk()); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(DB.orders.length,1); assert.ok(!('request_key' in DB.orders[0]));
});
test('menu page: one key per order attempt, reused on a retry, renewed when the content changes, cleared once saved, and sent with the order',()=>{
  const o=read('public/menu/js/06-order.js');
  assert.match(o,/window\._reqKey=\{fp:_fp,key:/); assert.match(o,/!window\._reqKey\|\|window\._reqKey\.fp!==_fp/); assert.match(o,/request_key:window\._reqKey\.key/);
  assert.match(o,/window\._reqKey=null;\s*\/\/ saved/);
  const fp=o.slice(o.indexOf('const _fp=JSON.stringify('),o.indexOf('if(!window._reqKey'));
  for(const part of ['cart.map','total','_orderType','_selectedArea','method.id','_slotValue','customer.phone'])assert.ok(fp.includes(part),'the key depends on '+part);
});
test('SQL: a nullable column + a UNIQUE partial index, in the dated file and merged into schema.sql',()=>{
  for(const f of ['supabase/2026-10-26_order_request_key.sql','supabase/schema.sql']){ const s=read(f);
    assert.match(s,/alter table orders add column if not exists request_key text;/); assert.match(s,/create unique index if not exists uq_orders_request_key on orders \(request_key\) where request_key is not null;/); }
});
