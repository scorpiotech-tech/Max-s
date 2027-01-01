process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');

// ---- tiny fake database: answers by table name, records every write ----
let DB, WRITES;
function reset(){
  WRITES=[];
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true,hours:[]}],
    shifts:[], customers:[], orders:[],
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'},
                {id:'m2',name:'Fries',price:40,offer:{active:true,newPrice:30},active:true,category_id:'c1'},
                {id:'m3',name:'Hidden',price:10,offer:{},active:false,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'s0',item_id:'m1',name:'Single',extra_price:0,active:true},{id:'s1',item_id:'m1',name:'Double',extra_price:150,active:true},{id:'s8',item_id:'m2',name:'Regular',extra_price:0,active:true},{id:'s9',item_id:'m2',name:'Big',extra_price:60,active:true}],
    item_flavors:[{id:'f1',item_id:'m1',name:'Spicy',extra_price:10,active:true}],
    offers:[{id:'o1',title:'Combo',price:200,active:true}],
    payment_methods:[{id:'p1',type:'cash',active:true}],
    delivery_areas:[{id:'a1',branch_id:'b1',name:'Area',fee:20,active:true},{id:'a2',branch_id:'b2',name:'Other',fee:5,active:true}],
    callcenter_managers:[{id:'cc1',active:true,branch_id:null,permissions:{orders:true,reports:true,customers:true}}],
    order_items:[], branch_item_stops:[],
  };
}
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0].replace(/^rpc\//,'rpc:');
  if(o&&o.method==='POST'){
    const body=JSON.parse(o.body); WRITES.push({table,body});
    if(table==='orders'){ if(DB.__failOrders)throw Object.assign(new Error('boom'),{status:500}); return [{id:'ord1',...body}]; }
    if(table==='customers')return [{id:'cu1',points:0,order_count:0,...body}];
    return null;
  }
  if(o&&o.method==='PATCH'){
    WRITES.push({table,patch:JSON.parse(o.body),q:String(q)});
    if(table==='orders'){
      if(DB.__onOrderPatch){const f=DB.__onOrderPatch;DB.__onOrderPatch=null;f();}   // test hook: something else changes the order right before this write lands
      const id=decodeURIComponent((String(q).match(/[?&]id=eq\.([^&]+)/)||[])[1]||''), guard=(String(q).match(/order_status=eq\.([^&]+)/)||[])[1];
      const hit=(DB.orders||[]).filter(r=>String(r.id)===id&&(!guard||r.order_status===guard));
      for(const r of hit)Object.assign(r,JSON.parse(o.body));
      return JSON.parse(JSON.stringify(hit));
    }
    // atomic claim of a review discount: only flips used=false -> true once (DB.__claimLost simulates another order winning the race)
    if(table==='google_reviews'&&/used=eq\.false/.test(String(q))&&JSON.parse(o.body).used===true){
      const id=decodeURIComponent((String(q).match(/id=eq\.([^&]+)/)||[])[1]||''); const r=(DB.google_reviews||[]).find(x=>String(x.id)===id);
      if(DB.__claimLost||!r||r.used)return [];
      r.used=true; return [{...r}];
    }
    if(table==='customers'&&DB.__realCustomerPatch){   // opt-in: guarded points update like PostgREST (id=eq.X&points=eq.N)
      const id=decodeURIComponent((String(q).match(/[?&]id=eq\.([^&]+)/)||[])[1]||''), g=(String(q).match(/points=eq\.(-?\d+)/)||[])[1];
      const r=(DB.customers||[]).find(x=>String(x.id)===id&&(g==null||Number(x.points||0)===Number(g)));
      if(!r)return []; Object.assign(r,JSON.parse(o.body)); return [JSON.parse(JSON.stringify(r))];
    }
    if(table==='google_reviews'&&JSON.parse(o.body).used===false){const id=decodeURIComponent((String(q).match(/id=eq\.([^&]+)/)||[])[1]||''); const r=(DB.google_reviews||[]).find(x=>String(x.id)===id); if(r)r.used=false;}
    return [];
  }
  if(o&&o.method==='DELETE'){WRITES.push({table,deleted:String(q)});return [];}
  if(table.startsWith('rpc:'))return null;
  // honour simple eq./in. filters on columns the fake rows actually have (id=in.(a,b), phone=eq.x, ...)
  const params=new URLSearchParams(String(q).split('?')[1]||'');
  let rows=DB[table]||[];
  for(const [col,val] of params){
    if(['select','order','limit'].includes(col))continue;
    rows=rows.filter(r=>{
      if(!(col in r))return true;
      if(val==='not.is.null')return r[col]!=null;
      if(val==='is.null')return r[col]==null;
      if(val.startsWith('eq.'))return String(r[col])===decodeURIComponent(val.slice(3));
      if(val.startsWith('in.('))return val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col]));
      return true;
    });
  }
  // like PostgREST: hand back fresh copies containing only the selected columns (embedded selects like customers(name) are ignored)
  const sel=(params.get('select')||'*');
  const cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:{mode:'manual',manualOpen:true,scheduling:{same_day_only:false}}},loyalty:{enabled:false}});
// customerFromToken keeps its own private db handle inside _lib, so stub it with the fake customers table (phone lookup, like production)
lib.customerFromToken=async(req,phone)=>DB.customers.find(c=>c.phone===String(phone||'').replace(/\D/g,''))||null;
lib.customerFromTokenStrict=async(req,phone)=>{const p=lib.auth(req,'customer');if(!p||!p.id)return null;const c=DB.customers.find(x=>x.id===p.id);return c&&(!phone||c.phone===String(phone).replace(/\D/g,''))?c:null;};
const {priceItems,PriceError}=require('../api/_pricing');
const S=require('../api/_sched');
const orders=require('../api/orders');
lib.allBranchId=async()=>null;
const callcenter=require('../api/callcenter');
const ccAuth=()=>({authorization:'Bearer '+lib.issue('callcenter','cc1')});

function call(handler,method,url,body,headers){
  const req=Readable.from([JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers=headers||{}; req.socket={remoteAddress:'1.2.3.4'};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
const lastSlot=async()=>{ const rows=await S.slotsFor(DB.branches[0],S.getSettings({scheduling:{same_day_only:false}})); return rows[rows.length-1]; };

test('priceItems: prices come from the database, never from the browser',async()=>{
  reset();
  const r=await priceItems([
    {id:'m1',qty:2,size_id:'s0',price:1},                       // browser price 1 is ignored -> 100
    {id:'m1',qty:1,size_id:'s1',flavor_id:'f1'},   // size replaces base (150) + flavor extra (10)
    {id:'m2',qty:1,size_id:'s8'},                // live item offer price 30, not 40 (size s8 has no extra => base price stays)
    {kind:'offer',id:'o1',qty:1,price:5},          // offer price 200
  ]);
  assert.equal(r.subtotal,200+160+30+200);
  assert.equal(r.lines[1].size,'Double'); assert.equal(r.lines[1].flavor,'Spicy'); assert.equal(r.lines[1].price,160);
});
test('priceItems: rejects inactive items, foreign sizes, bad quantities, empty cart',async()=>{
  reset();
  await assert.rejects(()=>priceItems([{id:'m3',qty:1}]),e=>e instanceof PriceError&&e.status===423);
  await assert.rejects(()=>priceItems([{id:'m1',qty:1,size_id:'s9'}]),e=>e instanceof PriceError&&e.status===400);
  await assert.rejects(()=>priceItems([{id:'m1',qty:100,size_id:'s0'}]),e=>e instanceof PriceError&&e.status===400);
  await assert.rejects(()=>priceItems([{id:'m1',qty:1.5,size_id:'s0'}]),e=>e instanceof PriceError&&e.status===400);
  await assert.rejects(()=>priceItems([{qty:1}]),e=>e instanceof PriceError&&e.status===400);
  await assert.rejects(()=>priceItems([]),e=>e instanceof PriceError&&e.status===400);
});
test('orders?action=slots: public list shows free/full but never the counts',async()=>{
  reset();
  const r=await call(orders,'GET','/api/orders?action=slots&branch_id=b1');
  assert.equal(r.status,200); assert.equal(r.json.enabled,true); assert.ok(r.json.data.length>0);
  assert.deepEqual(Object.keys(r.json.data[0]).sort(),['date','full','label','time']);
});
test('customer scheduled order: server total, order_items saved, works with no open shift',async()=>{
  reset(); const slot=await lastSlot();
  const r=await call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',password:'secret123',scheduled_for:slot.time,items:[{id:'m1',qty:2,size_id:'s0',price:1}]});
  assert.equal(r.status,200,JSON.stringify(r.json));
  const ord=WRITES.find(w=>w.table==='orders').body;
  assert.equal(ord.is_scheduled,true); assert.equal(ord.scheduled_for,new Date(slot.time).toISOString()); assert.equal(ord.total,200);
  const its=WRITES.find(w=>w.table==='order_items').body;
  assert.equal(its.length,1); assert.equal(its[0].name_snapshot,'Burger'); assert.equal(its[0].total,200);
  assert.equal(r.json.data.scheduled_for,new Date(slot.time).toISOString());
});
test('customer scheduled order: bad time is rejected, full slot is rejected',async()=>{
  reset();
  let r=await call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',scheduled_for:new Date(Date.now()+10*60000).toISOString(),items:[{id:'m1',qty:1,size_id:'s0'}]});
  assert.equal(r.status,400); assert.ok(!WRITES.some(w=>w.table==='orders'));
  const slot=await lastSlot(); const cap=S.getSettings({}).capacity;
  DB.orders=Array.from({length:cap},()=>({scheduled_for:slot.time,order_status:'new'}));
  r=await call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',scheduled_for:slot.time,items:[{id:'m1',qty:1,size_id:'s0'}]});
  assert.equal(r.status,400); assert.match(r.json.error,/اتملى/);
});
test('normal (non-scheduled) order still needs an open shift',async()=>{
  reset();
  const r=await call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',items:[{id:'m1',qty:1,size_id:'s0'}]});
  assert.equal(r.status,423);
});
test('scheduled order is blocked when the site is manually closed',async()=>{
  reset(); const slot=await lastSlot();
  const keep=lib.getState;
  const closed=async()=>({landing:{order_settings:{mode:'manual',manualOpen:false}},loyalty:{enabled:false}});
  // orders.js captured getState at load time, so re-load it with the closed state
  lib.getState=closed; delete require.cache[require.resolve('../api/orders')];
  const ordersClosed=require('../api/orders'); lib.getState=keep;
  const r=await call(ordersClosed,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',scheduled_for:slot.time,items:[{id:'m1',qty:1,size_id:'s0'}]});
  assert.equal(r.status,423);
});

test('call-center scheduled order: items + delivery fee are priced by the server, typed total is ignored',async()=>{
  reset(); const slot=await lastSlot();
  const r=await call(callcenter,'POST','/api/callcenter?action=order_create_scheduled',{name:'Sara',phone:'01112345678',branch_id:'b1',order_type:'delivery',address:'x street',area_id:'a1',total:1,scheduled_for:slot.time,items:[{id:'m1',qty:2,size_id:'s1'},{kind:'offer',id:'o1',qty:1}]},ccAuth());
  assert.equal(r.status,200,JSON.stringify(r.json));
  const ord=WRITES.find(w=>w.table==='orders').body;
  assert.equal(ord.subtotal,150*2+200); assert.equal(ord.delivery_fee,20); assert.equal(ord.total,520); assert.equal(ord.area_id,'a1');
  const its=WRITES.find(w=>w.table==='order_items').body;
  assert.equal(its.length,2); assert.equal(its[0].size_snapshot,'Double'); assert.equal(r.json.data.total,520);
});
test('call-center scheduled order: no items / no area / area of another branch are rejected',async()=>{
  reset(); const slot=await lastSlot();
  const base={name:'Sara',phone:'01112345678',branch_id:'b1',order_type:'delivery',address:'x',area_id:'a1',scheduled_for:slot.time,items:[{id:'m1',qty:1,size_id:'s0'}]};
  let r=await call(callcenter,'POST','/api/callcenter?action=order_create_scheduled',{...base,items:[]},ccAuth()); assert.equal(r.status,400);
  r=await call(callcenter,'POST','/api/callcenter?action=order_create_scheduled',{...base,area_id:null},ccAuth()); assert.equal(r.status,400);
  r=await call(callcenter,'POST','/api/callcenter?action=order_create_scheduled',{...base,area_id:'a2'},ccAuth()); assert.equal(r.status,400);
  assert.ok(!WRITES.some(w=>w.table==='orders'));
});
test('reports: per-branch totals and day-by-day sales skip cancelled orders',async()=>{
  reset();
  DB.branches.push({id:'b2',name:'فرع 2',active:true,hours:[]});
  const at=(iso,branch_id,total,order_status='new',business_date=null,is_scheduled=false)=>({created_at:iso,branch_id,total,order_status,business_date,is_scheduled});
  DB.orders=[at('2026-09-29T10:00:00Z','b1',100,'delivered','2026-09-29'),at('2026-09-29T11:00:00Z','b2',50,'new','2026-09-29',true),at('2026-09-29T12:00:00Z','b1',999,'cancelled','2026-09-29'),at('2026-09-30T09:00:00Z','b1',70,'new','2026-09-30')];
  const r=await call(callcenter,'GET','/api/callcenter?action=reports&from=2026-09-01&to=2026-09-30',null,ccAuth());
  assert.equal(r.status,200,JSON.stringify(r.json));
  const d=r.json.data;
  assert.deepEqual(d.branch_totals.map(x=>[x.name,x.revenue,x.orders]),[['فرع 1',170,2],['فرع 2',50,1]]);
  assert.equal(d.branch_daily[0].date,'2026-09-30'); assert.equal(d.branch_daily[1].revenue,150); assert.equal(d.branch_daily[1].scheduled,1);
  assert.equal(d.hours_all.length,24);
});

const FULL='15 شارع النصر الدور 3 شقة 6';
function withCustomer(){
  DB.customers=[{id:'cu1',phone:'01012345678',name:'Ali',phone2:'01099999999',saved_address:FULL,points:5,order_count:1,pass_hash:'x'}];
  DB.orders=[{id:'o9',order_number:'Order 3',customer_id:'cu1',order_type:'delivery',area_id:'a1',branch_id:'b1',address:FULL,order_status:'delivered',created_at:new Date().toISOString(),subtotal:100,delivery_fee:20,discount:0,total:120}];
}
test('phone-only lookup never returns the full address or the second phone',async()=>{
  reset(); withCustomer();
  const r=await call(orders,'GET','/api/orders?action=customer_lookup&phone=01012345678');
  assert.equal(r.status,200); assert.equal(r.json.found,true);
  const raw=JSON.stringify(r.json);
  assert.ok(!raw.includes('شقة 6')&&!raw.includes('الدور')&&!raw.includes('01099999999'),raw);
  assert.equal(r.json.data.has_saved_address,true); assert.match(r.json.data.address_hint,/••••$/);
  assert.equal(r.json.data.last_order.address,undefined);
});
test('account view (points + orders) has no address and no second phone',async()=>{
  reset(); withCustomer();
  const r=await call(orders,'GET','/api/orders?action=customer&phone=01012345678',null,{authorization:'Bearer '+lib.issueCustomerToken({id:'cu1',phone:'01012345678'})});
  assert.equal(r.status,200); const raw=JSON.stringify(r.json);
  assert.ok(!raw.includes('شارع')&&!raw.includes('01099999999'),raw); assert.equal(r.json.data.customer.points,5);
});
test('track by phone alone masks the address; track with phone + order number shows it',async()=>{
  reset(); withCustomer();
  const a=await call(orders,'GET','/api/orders?action=track_by_phone&phone=01012345678');
  assert.equal(a.status,200); assert.ok(!JSON.stringify(a.json).includes('شقة 6')); assert.match(a.json.data[0].address,/••••$/);
  const b=await call(orders,'GET','/api/orders?action=track&phone=01012345678&order_number=3');
  assert.equal(b.status,200,JSON.stringify(b.json)); assert.equal(b.json.data.address,FULL);
});
test('"use saved address": server fills the address itself; without the flag an empty address is rejected',async()=>{
  reset(); withCustomer(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  const body={customer:{name:'Ali',phone:'01012345678'},order_type:'delivery',area_id:'a1',branch_id:'b1',payment_method_id:'p1',items:[{id:'m1',qty:1,size_id:'s0'}]};
  let r=await call(orders,'POST','/api/orders?action=create',{...body,use_saved_address:true});
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(WRITES.find(w=>w.table==='orders').body.address,FULL);
  assert.ok(!JSON.stringify(r.json).includes('شقة 6'));      // the response to the browser never contains it
  WRITES.length=0;
  r=await call(orders,'POST','/api/orders?action=create',body);
  assert.equal(r.status,400); assert.ok(!WRITES.some(w=>w.table==='orders'));
});

// ---------------- account password ----------------
const PH='01055550001';
const bearer=id=>({authorization:'Bearer '+lib.issueCustomerToken({id,phone:PH})});
async function withPassword(pass){
  DB.customers=[{id:'cu2',phone:PH,name:'Mona',points:50,order_count:2,pass_hash:await lib.hashCode(pass)}];
  DB.orders=[{id:'o20',order_number:'Order 7',customer_id:'cu2',order_status:'delivered',created_at:new Date().toISOString(),total:180}];
}
test('login: right password gives a token; wrong/unknown phone is refused and counted',async()=>{
  reset(); await withPassword('secret1');
  let r=await call(orders,'POST','/api/orders?action=login',{phone:PH,password:'secret1'});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(r.json.token); assert.equal(r.json.customer.points,50);
  r=await call(orders,'POST','/api/orders?action=login',{phone:PH,password:'nope'}); assert.equal(r.status,401);
  r=await call(orders,'POST','/api/orders?action=login',{phone:'01055550099',password:'secret1'}); assert.equal(r.status,401);
});
test('login: locked after 5 wrong passwords, even with the right one',async()=>{
  reset(); const P2='01055550016'; DB.customers=[{id:'cu16',phone:P2,name:'Lock',points:1,pass_hash:await lib.hashCode('secret1')}];
  for(let i=0;i<5;i++){ const r=await call(orders,'POST','/api/orders?action=login',{phone:P2,password:'bad'+i}); assert.equal(r.status,401); }
  const r=await call(orders,'POST','/api/orders?action=login',{phone:P2,password:'secret1'});
  assert.equal(r.status,429);
});
test('login: account with no password yet is told to set one (409)',async()=>{
  reset(); DB.customers=[{id:'cu3',phone:'01055550003',name:'Old',points:9,order_count:1}];
  const r=await call(orders,'POST','/api/orders?action=login',{phone:'01055550003',password:'whatever'});
  assert.equal(r.status,409); assert.equal(r.json.need_set_password,true);
});
test('points page needs the login token: phone alone gets 401, token gets points',async()=>{
  reset(); await withPassword('secret1');
  let r=await call(orders,'GET','/api/orders?action=customer&phone='+PH);
  assert.equal(r.status,401); assert.equal(r.json.has_password,true); assert.ok(!JSON.stringify(r.json).includes('50'));
  r=await call(orders,'GET','/api/orders?action=customer&phone='+PH,null,bearer('cu2'));
  assert.equal(r.status,200); assert.equal(r.json.data.customer.points,50);
  // a token of another customer does not open this phone
  DB.customers.push({id:'cu4',phone:'01055550004',name:'X',points:1});
  r=await call(orders,'GET','/api/orders?action=customer&phone='+PH,null,bearer('cu4'));
  assert.equal(r.status,401);
});
test('spending points needs the token; with it the balance is deducted',async()=>{
  reset(); await withPassword('secret1'); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  const body={customer:{name:'Mona',phone:PH},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',discount_type:'points',points_used:10,items:[{id:'m1',qty:1,size_id:'s0'}]};
  let r=await call(orders,'POST','/api/orders?action=create',body);
  assert.equal(r.status,401,JSON.stringify(r.json)); assert.ok(!WRITES.some(w=>w.table==='orders'));
});
test('set_password: needs a real order (number + total); then login works with the new password',async()=>{
  reset(); DB.customers=[{id:'cu5',phone:'01055550005',name:'Old',points:9,order_count:1}];
  DB.orders=[{id:'o21',order_number:'Order 4',customer_id:'cu5',order_status:'delivered',created_at:new Date().toISOString(),total:95}];
  const base={phone:'01055550005',order_number:'4',total:95,password:'newpass1'};
  let r=await call(orders,'POST','/api/orders?action=set_password',{...base,total:1}); assert.equal(r.status,401);
  r=await call(orders,'POST','/api/orders?action=set_password',{...base,password:'123'}); assert.equal(r.status,400);
  r=await call(orders,'POST','/api/orders?action=set_password',base); assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(r.json.token);
  const patch=WRITES.find(w=>w.table==='customers'&&w.patch); assert.match(patch.patch.pass_hash,/^scrypt:/); assert.ok(!JSON.stringify(patch).includes('newpass1'));
  DB.customers[0].pass_hash=patch.patch.pass_hash;
  r=await call(orders,'POST','/api/orders?action=login',{phone:'01055550005',password:'newpass1'}); assert.equal(r.status,200);
});
test('new customer: password chosen at the first order is stored hashed, never in clear text',async()=>{
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  const r=await call(orders,'POST','/api/orders?action=create',{customer:{name:'New',phone:'01055550006'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',password:'mypass99',items:[{id:'m1',qty:1,size_id:'s0'}]});
  assert.equal(r.status,200,JSON.stringify(r.json));
  const row=WRITES.find(w=>w.table==='customers'&&w.body).body;
  assert.match(row.pass_hash,/^scrypt:/); assert.ok(!JSON.stringify(WRITES).includes('mypass99')); assert.ok(!JSON.stringify(r.json).includes('mypass99'));
});
test('lookup tells the menu page whether the customer already has a password',async()=>{
  reset(); await withPassword('secret1');
  let r=await call(orders,'GET','/api/orders?action=customer_lookup&phone='+PH); assert.equal(r.json.data.has_password,true);
  assert.ok(!JSON.stringify(r.json).includes('scrypt'));
  DB.customers[0].pass_hash=null; r=await call(orders,'GET','/api/orders?action=customer_lookup&phone='+PH); assert.equal(r.json.data.has_password,false);
});

// ---------------- ratings + call-center accounts ----------------
const ratings=require('../api/ratings');
const RP='01066660001';
function ratingSetup(){
  reset();
  DB.customers=[{id:'cu7',phone:RP,name:'Rana',points:0,order_count:2}];
  DB.orders=[
    {id:'r1',order_number:'Order 11',customer_id:'cu7',order_status:'delivered',rating:null,created_at:new Date().toISOString()},
    {id:'r2',order_number:'Order 12',customer_id:'cu7',order_status:'preparing',rating:null,created_at:new Date().toISOString()},
    {id:'r3',order_number:'Order 13',customer_id:'cu7',order_status:'delivered',rating:4,created_at:new Date().toISOString()},
  ];
}
const rateBody=(n,stars,extra)=>({phone:RP,order_number:n,stars,...(extra||{})});
test('rate_order: delivered order can be rated once, with a comment',async()=>{
  ratingSetup();
  const r=await call(ratings,'POST','/api/ratings?action=rate_order',rateBody('11',5,{comment:'  ممتاز  '}));
  assert.equal(r.status,200,JSON.stringify(r.json));
  const w=WRITES.find(x=>x.table==='orders'&&x.patch);
  assert.equal(w.patch.rating,5); assert.equal(w.patch.rating_comment,'ممتاز'); assert.ok(w.patch.rated_at);
});
test('rate_order: not delivered, already rated, bad stars, unknown order are all refused',async()=>{
  ratingSetup();
  let r=await call(ratings,'POST','/api/ratings?action=rate_order',rateBody('12',5)); assert.equal(r.status,403);
  r=await call(ratings,'POST','/api/ratings?action=rate_order',rateBody('13',5)); assert.equal(r.status,409);
  r=await call(ratings,'POST','/api/ratings?action=rate_order',rateBody('11',9)); assert.equal(r.status,400);
  r=await call(ratings,'POST','/api/ratings?action=rate_order',rateBody('99',5)); assert.equal(r.status,404);
  assert.ok(!WRITES.some(x=>x.patch));
});
test('rate_order: a stranger phone cannot rate someone else order',async()=>{
  ratingSetup();
  const r=await call(ratings,'POST','/api/ratings?action=rate_order',{phone:'01066660099',order_number:'11',stars:1});
  assert.equal(r.status,401); assert.ok(!WRITES.some(x=>x.patch));
});
test('summary: menu rating stays hidden under 5 ratings and shows the real average after',async()=>{
  ratingSetup();
  DB.orders=[1,2,3,4].map(i=>({id:'s'+i,rating:5}));
  let r=await call(ratings,'GET','/api/ratings?action=summary');
  assert.equal(r.status,200); assert.equal(r.json.data.show,false); assert.equal(r.json.data.count,4);
});
test('summary: with 5+ ratings it shows the real average',async()=>{
  reset(); DB.orders=[5,5,4,4,3].map((x,i)=>({id:'t'+i,rating:x}));
  delete require.cache[require.resolve('../api/ratings')];   // fresh 60s cache
  const fresh=require('../api/ratings');
  const r=await call(fresh,'GET','/api/ratings?action=summary');
  assert.equal(r.json.data.show,true); assert.equal(r.json.data.count,5); assert.equal(r.json.data.avg,4.2);
});
test('call center: accounts list shows who has a password / failed a lot, never the hash',async()=>{
  reset();
  DB.customers=[
    {id:'k1',phone:'01070000001',name:'A',points:1,order_count:2,pass_hash:'scrypt:x:y',pass_fail_count:0,created_at:'2026-09-30'},
    {id:'k2',phone:'01070000002',name:'B',points:0,order_count:1,pass_hash:null,pass_fail_count:0,created_at:'2026-09-29'},
    {id:'k3',phone:'01070000003',name:'C',points:4,order_count:5,pass_hash:'scrypt:x:y',pass_fail_count:4,pass_last_fail_at:'2026-09-30T10:00:00Z',created_at:'2026-09-28'},
  ];
  let r=await call(callcenter,'GET','/api/callcenter?action=customers',null,ccAuth());
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(!JSON.stringify(r.json).includes('scrypt'));
  assert.deepEqual({total:r.json.stats.total,with_password:r.json.stats.with_password,without_password:r.json.stats.without_password,failed:r.json.stats.failed},{total:3,with_password:2,without_password:1,failed:1});   // (the stats also carry order/spend numbers now - see customers_data.test.js)
  r=await call(callcenter,'GET','/api/callcenter?action=customers&filter=failed',null,ccAuth()); assert.deepEqual(r.json.data.map(x=>x.id),['k3']);
  r=await call(callcenter,'GET','/api/callcenter?action=customers&filter=nopass',null,ccAuth()); assert.deepEqual(r.json.data.map(x=>x.id),['k2']);
});
test('call center: reset clears the password + lock counters; unlock keeps the password',async()=>{
  reset(); DB.customers=[{id:'k3',phone:'01070000003',name:'C',pass_hash:'scrypt:x:y',pass_fail_count:4}];
  let r=await call(callcenter,'POST','/api/callcenter?action=customer_unlock',{id:'k3'},ccAuth());
  assert.equal(r.status,200); let p=WRITES.find(w=>w.table==='customers'&&w.patch).patch; assert.deepEqual(p,{pass_fail_count:0});
  WRITES.length=0;
  r=await call(callcenter,'POST','/api/callcenter?action=customer_reset_password',{id:'k3'},ccAuth());
  assert.equal(r.status,200); p=WRITES.find(w=>w.table==='customers'&&w.patch).patch; assert.deepEqual(p,{pass_hash:null,pass_fail_count:0});
  r=await call(callcenter,'POST','/api/callcenter?action=customer_reset_password',{id:'nope'},ccAuth()); assert.equal(r.status,404);
});
test('call center: ratings report counts stars and lists low ratings with comments',async()=>{
  reset();
  DB.orders=[{id:'a',order_number:'Order 1',rating:5,rating_comment:null,rated_at:'2026-09-30T10:00:00Z',branch_id:'b1'},{id:'b',order_number:'Order 2',rating:2,rating_comment:'بارد',rated_at:'2026-09-30T11:00:00Z',branch_id:'b1'}];
  const r=await call(callcenter,'GET','/api/callcenter?action=ratings',null,ccAuth());
  assert.equal(r.status,200,JSON.stringify(r.json)); const d=r.json.data;
  assert.equal(d.count,2); assert.equal(d.avg,3.5); assert.equal(d.dist[2],1); assert.equal(d.recent_low.length,1); assert.equal(d.recent_low[0].comment,'بارد');
});

test('call center unlock: a customer locked out by wrong passwords can log in again right after',async()=>{
  reset(); const P3='01070000044';
  DB.customers=[{id:'k44',phone:P3,name:'Locked',points:1,pass_hash:await lib.hashCode('rightpass')}];
  for(let i=0;i<5;i++) await call(orders,'POST','/api/orders?action=login',{phone:P3,password:'bad'+i});
  let r=await call(orders,'POST','/api/orders?action=login',{phone:P3,password:'rightpass'}); assert.equal(r.status,429);
  r=await call(callcenter,'POST','/api/callcenter?action=customer_unlock',{id:'k44'},ccAuth()); assert.equal(r.status,200);
  r=await call(orders,'POST','/api/orders?action=login',{phone:P3,password:'rightpass'}); assert.equal(r.status,200,JSON.stringify(r.json));
});
test('login records failed attempts for the call-center screen',async()=>{
  reset(); const P4='01070000055';
  DB.customers=[{id:'k55',phone:P4,name:'F',points:0,pass_hash:await lib.hashCode('rightpass'),pass_fail_count:2}];
  await call(orders,'POST','/api/orders?action=login',{phone:P4,password:'wrong'});
  const w=WRITES.find(x=>x.table==='customers'&&x.patch&&x.patch.pass_fail_count!=null);
  assert.equal(w.patch.pass_fail_count,3); assert.ok(w.patch.pass_last_fail_at);
});

test('create_password: brand-new number gets an account + hashed password; numbers with orders or a password are refused',async()=>{
  reset();
  let r=await call(orders,'POST','/api/orders?action=create_password',{phone:'01055550077',name:'Nour',password:'abc'}); assert.equal(r.status,400);
  r=await call(orders,'POST','/api/orders?action=create_password',{phone:'01055550077',name:'Nour',password:'k9x2m4a7'});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(r.json.token);
  const row=WRITES.find(w=>w.table==='customers'&&w.body).body; assert.match(row.pass_hash,/^scrypt:/); assert.ok(!JSON.stringify(WRITES).includes('k9x2m4a7'));
  // number that already ordered but has no password yet: creates one directly (no order-number / total proof)
  reset(); DB.customers=[{id:'cu9',phone:'01055550078',name:'Old',points:5}];
  DB.orders=[{id:'o90',order_number:'Order 1',customer_id:'cu9',order_status:'delivered',created_at:new Date().toISOString(),total:50}];
  r=await call(orders,'POST','/api/orders?action=create_password',{phone:'01055550078',password:'k9x2m4a7'});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.ok(r.json.token); assert.notEqual(r.json.need_proof,true); assert.ok(WRITES.some(w=>w.patch&&w.patch.pass_hash));
  // number that already has a password
  reset(); DB.customers=[{id:'cu10',phone:'01055550079',name:'P',points:5,pass_hash:'scrypt:x'}];
  r=await call(orders,'POST','/api/orders?action=create_password',{phone:'01055550079',password:'k9x2m4a7'});
  assert.equal(r.status,409); assert.equal(r.json.has_password,true);
});


test('priceItems: an item stopped in ONE branch is blocked there only',async()=>{
  reset(); DB.branch_item_stops=[{branch_id:'b1',item_id:'m1'}];
  await assert.rejects(()=>priceItems([{id:'m1',qty:1,size_id:'s0'}],'b1'),e=>e instanceof PriceError&&e.status===423&&/الفرع/.test(e.message));
  const ok=await priceItems([{id:'m1',qty:1,size_id:'s0'}],'b2');           // other branch still sells it
  assert.equal(ok.subtotal,100);
  const ok2=await priceItems([{id:'m1',qty:1,size_id:'s0'}]);                // no branch given => unchanged behaviour
  assert.equal(ok2.subtotal,100);
});

test('new customer: an order without a password is refused (points must be protected from the first order)',async()=>{
  reset(); const slot=await lastSlot();
  const body={customer:{name:'Fresh',phone:'01099990001'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',scheduled_for:slot.time,items:[{id:'m1',qty:1,size_id:'s0'}]};
  let r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.1'});
  assert.equal(r.status,400); assert.equal(r.json.need_password,true); assert.ok(!WRITES.some(w=>w.table==='orders'));
});

test('old customer without a password: the next order must set one, and it is saved',async()=>{
  reset(); const slot=await lastSlot();
  DB.customers=[{id:'cuOld',phone:'01077770001',name:'Old',points:20,order_count:3}];
  const body={customer:{name:'Old',phone:'01077770001'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',scheduled_for:slot.time,items:[{id:'m1',qty:1,size_id:'s0'}]};
  const r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.2'});
  assert.equal(r.status,400); assert.equal(r.json.need_password,true); assert.ok(!WRITES.some(w=>w.table==='orders'));
});

test('password rule is ordinary: only too short is refused on create_password and set_password; easy ones like 111111 are accepted',async()=>{
  reset();
  let r=await call(orders,'POST','/api/orders?action=create_password',{phone:'01055550088',name:'Weak',password:'12345'});
  assert.equal(r.status,400); assert.match(r.json.error,/6/);
  assert.ok(!WRITES.some(w=>w.table==='customers'&&w.body&&w.body.pass_hash));
  r=await call(orders,'POST','/api/orders?action=create_password',{phone:'01055550088',name:'Weak',password:'111111'});
  assert.notEqual(r.status,400,JSON.stringify(r.json));
  r=await call(orders,'POST','/api/orders?action=set_password',{phone:'01055550005',order_number:'4',total:95,password:'12345'});
  assert.equal(r.status,400); assert.match(r.json.error,/6/);
});
test('first order: a too-short or missing password stops the order with need_password; an easy 6-character one is accepted; no customer is created when refused',async()=>{
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  const mk=password=>({customer:{name:'New',phone:'01055550009'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',password,items:[{id:'m1',qty:1,size_id:'s0'}]});
  let r=await call(orders,'POST','/api/orders?action=create',mk('12345'),{'x-forwarded-for':'9.9.9.31'});
  assert.equal(r.status,400); assert.equal(r.json.need_password,true); assert.match(r.json.error,/6/);
  r=await call(orders,'POST','/api/orders?action=create',mk(undefined),{'x-forwarded-for':'9.9.9.31'});
  assert.equal(r.status,400); assert.equal(r.json.need_password,true);
  assert.ok(!WRITES.some(w=>w.table==='customers'&&w.body));
  r=await call(orders,'POST','/api/orders?action=create',mk('111111'),{'x-forwarded-for':'9.9.9.31'});
  assert.equal(r.status,200,JSON.stringify(r.json));
});
test('max 2 active orders per phone: the 3rd is refused until one finishes; finished/cancelled/stale ones do not count',async()=>{
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  const now=new Date().toISOString(), old=new Date(Date.now()-13*3600*1000).toISOString();
  DB.customers=[{id:'cuA',phone:'01055550040',name:'A',points:0,pass_hash:'scrypt:x'}];
  const body={customer:{name:'A',phone:'01055550040'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',items:[{id:'m1',qty:1,size_id:'s0'}]};
  const IP={'x-forwarded-for':'9.9.9.41'};
  DB.orders=[
    {id:'a1',customer_id:'cuA',order_status:'new',is_scheduled:false,created_at:now},
    {id:'a2',customer_id:'cuA',order_status:'preparing',is_scheduled:false,created_at:now},
    {id:'a3',customer_id:'cuA',order_status:'delivered',is_scheduled:false,created_at:now},
    {id:'a4',customer_id:'cuA',order_status:'cancelled',is_scheduled:false,created_at:now}];
  let r=await call(orders,'POST','/api/orders?action=create',body,IP);
  assert.equal(r.status,409); assert.equal(r.json.too_many_active,true); assert.match(r.json.error,/قيد التنفيذ/);
  assert.ok(!WRITES.some(w=>w.table==='orders'&&w.body));
  // one active + one finished: allowed
  DB.orders=[{id:'a1',customer_id:'cuA',order_status:'out_for_delivery',is_scheduled:false,created_at:now},{id:'a3',customer_id:'cuA',order_status:'delivered',is_scheduled:false,created_at:now}];
  r=await call(orders,'POST','/api/orders?action=create',body,IP); assert.notEqual(r.status,409,JSON.stringify(r.json));
  // two active but one is a stale normal order (>12h): allowed; a scheduled one still counts however old
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}]; DB.customers=[{id:'cuA',phone:'01055550040',name:'A',points:0,pass_hash:'scrypt:x'}];
  DB.orders=[{id:'a1',customer_id:'cuA',order_status:'new',is_scheduled:false,created_at:old},{id:'a2',customer_id:'cuA',order_status:'new',is_scheduled:false,created_at:now}];
  r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.42'}); assert.notEqual(r.status,409,JSON.stringify(r.json));
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}]; DB.customers=[{id:'cuA',phone:'01055550040',name:'A',points:0,pass_hash:'scrypt:x'}];
  DB.orders=[{id:'a1',customer_id:'cuA',order_status:'new',is_scheduled:true,created_at:old},{id:'a2',customer_id:'cuA',order_status:'new',is_scheduled:false,created_at:now}];
  r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.43'}); assert.equal(r.status,409);
  // a brand-new number is never blocked by this rule
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  r=await call(orders,'POST','/api/orders?action=create',{...body,customer:{name:'N',phone:'01055550041'},password:'k9x2m4a7'},{'x-forwarded-for':'9.9.9.44'}); assert.equal(r.status,200,JSON.stringify(r.json));
});
test('call center: a picked branch limits every order/complaint/staff action to that branch; order_status takes fixed values only',async()=>{
  const setup=(branch_id)=>{ reset();
    DB.callcenter_managers=[{id:'cc1',active:true,branch_id,permissions:{orders:true,orders_cancel:true,complaints:true,staff:true,delivery:true}}];
    DB.branches=[{id:'b1',name:'الخليفة',active:true,hours:[]},{id:'b2',name:'المعادي',active:true,hours:[]}];
    DB.orders=[{id:'oA',branch_id:'b1',order_status:'new'},{id:'oB',branch_id:'b2',order_status:'new'}];
    DB.complaints=[{id:'cmA',branch_id:'b1'},{id:'cmB',branch_id:'b2'}];
    DB.staff=[{id:'sA',branch_id:'b1',active:true},{id:'sB',branch_id:'b2',active:true}];
    DB.delivery_areas=[{id:'dA',branch_id:'b1'},{id:'dB',branch_id:'b2'}];
  };
  const post=(action,body,q='')=>call(callcenter,'POST','/api/callcenter?action='+action+q,body,ccAuth());
  const patched=tbl=>WRITES.filter(w=>w.table===tbl&&w.patch);
  // --- all-branches manager, branch b1 picked in the screen
  setup(null);
  let r=await post('order_status',{id:'oB',status:'preparing'},'&branch_id=b1'); assert.equal(r.status,403); assert.equal(patched('orders').length,0);
  r=await post('order_status',{id:'oA',status:'preparing'},'&branch_id=b1'); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(patched('orders').length,1);
  r=await post('order_cancel',{id:'oB',reason:'x'},'&branch_id=b1'); assert.equal(r.status,403);
  r=await post('complaint_close',{id:'cmB'},'&branch_id=b1'); assert.equal(r.status,403);
  r=await post('complaint_reply',{id:'cmB',text:'hi'},'&branch_id=b1'); assert.equal(r.status,403);
  r=await post('order_status',{id:'nope',status:'preparing'},'&branch_id=b1'); assert.equal(r.status,404);
  // staff accounts are managed ONLY from the admin page: the call-center manager has no endpoint for them any more
  for(const a of ['staff_toggle','staff_save','staff']){ WRITES=[]; r=await post(a,{id:'sB',active:false,name:'x',phone:'01000000000',code:'123456'},'&branch_id=b1'); assert.notEqual(r.status,200,a); assert.equal(patched('staff').length,0,a); }
  WRITES=[]; r=await post('delivery_toggle',{id:'dB',active:false},'&branch_id=b1'); assert.equal(r.status,403); assert.equal(patched('delivery_areas').length,0);
  // --- fixed values only
  for(const bad of ['banana','new','cancelled','done','',undefined]){ WRITES=[]; r=await post('order_status',{id:'oA',status:bad}); assert.equal(r.status,400,String(bad)); assert.equal(patched('orders').length,0); }
  for(const ok of ['preparing','out_for_delivery','delivered']){ r=await post('order_status',{id:'oA',status:ok}); assert.equal(r.status,200,ok); }
  // --- no branch picked: sees and works on every branch
  r=await post('order_status',{id:'oB',status:'preparing'}); assert.equal(r.status,200,JSON.stringify(r.json));
  r=await post('order_cancel',{id:'oB',reason:'x'}); assert.equal(r.status,200);
  r=await post('complaint_close',{id:'cmB'}); assert.equal(r.status,200);
  // --- a branch manager is locked to his own branch, whatever the browser sends
  setup('b1');
  r=await post('order_status',{id:'oB',status:'preparing'},'&branch_id=b2'); assert.equal(r.status,403);
  r=await post('order_cancel',{id:'oB',reason:'x'},'&branch_id=b2'); assert.equal(r.status,403);
  r=await post('complaint_close',{id:'cmB'},'&branch_id=b2'); assert.equal(r.status,403);
  r=await post('order_status',{id:'oA',status:'preparing'},'&branch_id=b2'); assert.equal(r.status,200);
});
test('order numbers: per branch, normal 01,02.. and scheduled 001,002.. in their own series; customers find them by the number they see',async()=>{
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  const mk=(phone)=>({customer:{name:'N',phone},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',password:'k9x2m4a7',items:[{id:'m1',qty:1,size_id:'s0'}]});
  const row=(n,branch,sched)=>({id:'t'+n+branch+(sched?'s':''),order_number:n,branch_id:branch,is_scheduled:!!sched,order_status:'new',created_at:new Date().toISOString()});
  // branch b1 already has 01,02 + scheduled 001..003; branch b2 is far ahead (09) and must not matter
  DB.orders=[row('Order 01','b1'),row('Order 02','b1'),row('Order 001','b1',true),row('Order 002','b1',true),row('Order 003','b1',true),row('Order 09','b2'),row('Order 004','b2',true)];
  const r=await call(orders,'POST','/api/orders?action=create',mk('01055550051'),{'x-forwarded-for':'9.9.9.51'});
  assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(WRITES.find(w=>w.table==='orders'&&w.body).body.order_number,'Order 03');
  // a branch with no orders yet starts from 01 by itself
  DB.orders=[row('Order 09','b2')];
  WRITES=[]; const r2=await call(orders,'POST','/api/orders?action=create',mk('01055550053'),{'x-forwarded-for':'9.9.9.53'});
  assert.equal(r2.status,200,JSON.stringify(r2.json));
  assert.equal(WRITES.find(w=>w.table==='orders'&&w.body).body.order_number,'Order 01');
  // tracking: #03 finds the normal order; the scheduled spelling #003 does not; a plain 3 finds it too
  DB.customers=[{id:'cuT',phone:'01055550052',name:'T'}];
  DB.orders=[{id:'oT',order_number:'Order 03',customer_id:'cuT',branch_id:'b1',order_type:'pickup',total:50,order_status:'new',created_at:new Date().toISOString()}];
  const track=n=>call(orders,'GET','/api/orders?action=track&phone=01055550052&order_number='+encodeURIComponent(n),null,{'x-forwarded-for':'9.9.9.52'});
  for(const n of ['3','03','#03']){ const t=await track(n); assert.equal(t.status,200,n+' '+JSON.stringify(t.json)); assert.equal(t.json.data.order_number,'Order 03'); }
  assert.equal((await track('003')).status,404);
});
test('tracking by phone only: an unknown number gets an empty list, never a request for an order number',async()=>{
  reset();
  const r=await call(orders,'GET','/api/orders?action=track_by_phone&phone=01099990000',null,{'x-forwarded-for':'9.9.9.61'});
  assert.equal(r.status,200,JSON.stringify(r.json)); assert.deepEqual(r.json.data,[]); assert.ok(!r.json.need_verify);
});

test('review discount: claimed BEFORE the order is saved, only one order can use it, and it is given back if saving fails',async()=>{
  const PH='01055550071';
  const base=()=>({customer:{name:'Rev',phone:PH},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',discount_type:'review',items:[{id:'m1',qty:1,size_id:'s0'}]});
  const setup=()=>{ reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
    DB.customers=[{id:'cuR',phone:PH,name:'Rev',points:0,order_count:3,pass_hash:'scrypt:x'}];
    DB.google_reviews=[{id:'rv1',phone:PH,status:'approved',used:false,discount_type:'fixed',discount_value:10,created_at:'2026-10-01T00:00:00Z'}]; };
  const IP=n=>({'x-forwarded-for':'9.9.9.'+n,authorization:'Bearer '+lib.issueCustomerToken({id:'cuR',phone:PH})});
  // 1) happy path: the claim is written before the order row, and the discount is applied
  setup();
  let r=await call(orders,'POST','/api/orders?action=create',base(),IP(71)); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.data.discount,10);
  const iClaim=WRITES.findIndex(w=>w.table==='google_reviews'&&w.patch&&w.patch.used===true), iOrder=WRITES.findIndex(w=>w.table==='orders'&&w.body);
  assert.ok(iClaim>=0&&iOrder>=0&&iClaim<iOrder,'claim must come before the order is saved: '+iClaim+' vs '+iOrder);
  assert.equal(DB.google_reviews[0].used,true);
  // 2) the same discount can not be used by a second order
  r=await call(orders,'POST','/api/orders?action=create',base(),IP(72)); assert.equal(r.status,400); assert.match(r.json.error,/خصم تقييم/);
  // 3) race: another order claimed it between our check and our claim -> refused, nothing saved
  setup(); DB.__claimLost=true; WRITES=[];
  r=await call(orders,'POST','/api/orders?action=create',base(),IP(73)); assert.equal(r.status,409); assert.match(r.json.error,/اتستخدم/);
  assert.ok(!WRITES.some(w=>w.table==='orders'&&w.body),'no order saved');
  // 4) saving the order fails -> the discount is given back
  setup(); WRITES=[]; DB.__failOrders=true;
  r=await call(orders,'POST','/api/orders?action=create',base(),IP(74)); assert.ok(r.status>=500,String(r.status));
  assert.equal(DB.google_reviews[0].used,false,'released');
});
test('login lockout: the 6th try after 5 wrong passwords is refused with a message that says why and for how long',async()=>{
  reset(); const PH='01055550072';
  DB.customers=[{id:'cuL',phone:PH,name:'L',points:0,pass_hash:await lib.hashCode('rightpass1')}];
  let last; for(let i=0;i<7;i++){ last=await call(orders,'POST','/api/orders?action=login',{phone:PH,password:'wrongpass'},{'x-forwarded-for':'9.9.9.'+(80+i)}); }
  assert.equal(last.status,429); assert.match(last.json.error,/اتقفل/); assert.match(last.json.error,/15 دقيقة/);
});

test('undelivered scheduled order: any new order (normal or scheduled) is refused without the confirmation; with it the order goes through',async()=>{
  const now=new Date().toISOString(), when=new Date(Date.now()+5*3600*1000).toISOString();
  const mk=()=>{ reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
    DB.customers=[{id:'cuS',phone:'01055550050',name:'S',points:0,pass_hash:'scrypt:x'}];
    DB.orders=[{id:'s1',customer_id:'cuS',order_number:'Order 001',order_status:'new',is_scheduled:true,scheduled_for:when,branch_id:'b1',created_at:now}]; };
  const body={customer:{name:'S',phone:'01055550050'},order_type:'pickup',branch_id:'b1',payment_method_id:'p1',items:[{id:'m1',qty:1,size_id:'s0'}]};
  // normal order, no confirmation -> 409 with the summary, nothing saved
  mk(); let r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.51'});
  assert.equal(r.status,409); assert.equal(r.json.need_sched_confirm,true); assert.equal(r.json.pending_sched.label,'#001'); assert.equal(r.json.pending_sched.scheduled_for,when); assert.equal(r.json.pending_sched.branch_name,'فرع 1');
  assert.ok(!WRITES.some(w=>w.table==='orders'&&w.body));
  // confirm sent as anything but true is not accepted
  mk(); r=await call(orders,'POST','/api/orders?action=create',{...body,confirm_scheduled:'true'},{'x-forwarded-for':'9.9.9.52'}); assert.equal(r.status,409);
  // scheduled order, no confirmation -> also refused
  mk(); const slot=await lastSlot();
  r=await call(orders,'POST','/api/orders?action=create',{...body,scheduled_for:slot.time},{'x-forwarded-for':'9.9.9.53'}); assert.equal(r.status,409); assert.equal(r.json.need_sched_confirm,true);
  // confirmed -> goes through (normal and scheduled)
  mk(); r=await call(orders,'POST','/api/orders?action=create',{...body,confirm_scheduled:true},{'x-forwarded-for':'9.9.9.54'}); assert.equal(r.status,200,JSON.stringify(r.json));
  mk(); r=await call(orders,'POST','/api/orders?action=create',{...body,scheduled_for:slot.time,confirm_scheduled:true},{'x-forwarded-for':'9.9.9.55'}); assert.equal(r.status,200,JSON.stringify(r.json));
  // delivered / cancelled scheduled orders and normal active orders do not ask for it
  mk(); DB.orders[0].order_status='delivered'; r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.56'}); assert.equal(r.status,200,JSON.stringify(r.json));
  // (a cancelled order makes the NEXT cash order need a deposit - api/_deposit.js - so this one carries a small deposit; the point here is only that no scheduled-confirmation is asked)
  mk(); DB.payment_methods.push({id:'p2',type:'online',active:true,name:'تحويل'}); DB.orders[0].order_status='cancelled'; r=await call(orders,'POST','/api/orders?action=create',{...body,deposit:{method_id:'p2',amount:50,receipt:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='}},{'x-forwarded-for':'9.9.9.57'}); assert.equal(r.status,200,JSON.stringify(r.json)); assert.notEqual(r.json.need_sched_confirm,true);
  mk(); DB.orders[0].is_scheduled=false; r=await call(orders,'POST','/api/orders?action=create',body,{'x-forwarded-for':'9.9.9.58'}); assert.equal(r.status,200,JSON.stringify(r.json));
  // a brand-new number has nothing pending
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}];
  r=await call(orders,'POST','/api/orders?action=create',{...body,customer:{name:'N',phone:'01055550059'},password:'k9x2m4a7'},{'x-forwarded-for':'9.9.9.59'}); assert.equal(r.status,200,JSON.stringify(r.json));
});
test('customer_lookup (owner device only) returns the pending scheduled order summary, and nothing when there is none',async()=>{
  const now=new Date().toISOString(), when=new Date(Date.now()+5*3600*1000).toISOString();
  reset(); DB.customers=[{id:'cuL',phone:'01055550060',name:'L',points:0,pass_hash:'scrypt:x'}];
  DB.orders=[{id:'l1',customer_id:'cuL',order_number:'Order 002',order_status:'preparing',is_scheduled:true,scheduled_for:when,branch_id:'b1',created_at:now}];
  let r=await call(orders,'GET','/api/orders?action=customer_lookup&phone=01055550060',null,{'x-forwarded-for':'9.9.9.61'});
  assert.equal(r.status,200); assert.equal(r.json.data.pending_sched.label,'#002'); assert.equal(r.json.data.pending_sched.branch_name,'فرع 1');
  DB.orders[0].order_status='delivered';
  r=await call(orders,'GET','/api/orders?action=customer_lookup&phone=01055550060',null,{'x-forwarded-for':'9.9.9.62'});
  assert.equal(r.json.data.pending_sched,null);
});

// ---------- customer changes to his own scheduled order (edit / add / time / area) ----------
const PHE='01055550070';
const tokE=(id='cuE')=>({authorization:'Bearer '+lib.issueCustomerToken({id,phone:PHE})});
async function twoSlotsSameDay(){
  const rows=(await S.slotsFor(DB.branches[0],S.getSettings({scheduling:{same_day_only:false}}))).filter(x=>new Date(x.time).getTime()>Date.now()+3*3600*1000);
  const by={}; for(const r of rows)(by[r.date]=by[r.date]||[]).push(r);
  const day=Object.keys(by).find(d=>by[d].length>=3); assert.ok(day,'need a day with 3 slots'); return {slots:by[day],other:rows.find(r=>r.date!==day)};
}
async function mkEdit(extra){
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',staff_id:'st1',break_started_at:null}];
  DB.customers=[{id:'cuE',phone:PHE,name:'E',points:0,pass_hash:'scrypt:x'},{id:'cuX',phone:'01055550071',name:'X',points:0,pass_hash:'scrypt:x'}];
  DB.delivery_areas.push({id:'a3',branch_id:'b1',name:'Area 3',fee:35,active:true},{id:'a4',branch_id:'b1',name:'Off',fee:5,active:false});
  const {slots,other}=await twoSlotsSameDay();
  DB.orders=[Object.assign({id:'o1',order_number:'Order 001',customer_id:'cuE',order_type:'delivery',order_status:'new',payment_status:'pending',payment_method_id:'p1',is_scheduled:true,scheduled_for:slots[0].time,branch_id:'b1',area_id:'a1',address:'شارع النصر 12',notes:'',subtotal:200,delivery_fee:20,discount:10,total:210,created_at:new Date().toISOString()},extra||{})];
  DB.order_items=[{id:'li1',order_id:'o1',item_id:'m1',name_snapshot:'Burger',price_snapshot:100,qty:2,total:200}];
  WRITES.length=0; return {slots,other};
}
const post=(action,body,ip,hdr)=>call(orders,'POST','/api/orders?action='+action,Object.assign({phone:PHE,order_number:'001'},body),Object.assign({'x-forwarded-for':'8.8.8.'+ip},hdr===undefined?tokE():hdr));

test('scheduled change: only the account owner (token) can change the order',async()=>{
  const {slots}=await mkEdit();
  let r=await post('sched_time',{scheduled_for:slots[1].time},1,{}); assert.equal(r.status,401); assert.equal(r.json.need_login,true);
  r=await post('sched_time',{scheduled_for:slots[1].time},2,tokE('cuX')); assert.equal(r.status,401);
  assert.equal(DB.orders[0].scheduled_for,slots[0].time);
  r=await call(orders,'GET','/api/orders?action=sched_slots&phone='+PHE+'&order_number=001',null,{'x-forwarded-for':'8.8.8.3'}); assert.equal(r.status,401);
});
test('scheduled change: not scheduled / already received / inside the lock window / wrong number are refused',async()=>{
  let {slots}=await mkEdit({is_scheduled:false});
  let r=await post('sched_time',{scheduled_for:slots[1].time},11); assert.equal(r.status,400);
  ({slots}=await mkEdit({order_status:'preparing'})); r=await post('sched_time',{scheduled_for:slots[1].time},12); assert.equal(r.status,409); assert.match(r.json.error,/اتستلم/);
  ({slots}=await mkEdit({scheduled_for:new Date(Date.now()+30*60000).toISOString()})); r=await post('sched_time',{scheduled_for:slots[1].time},13); assert.equal(r.status,409); assert.equal(r.json.locked,true); assert.match(r.json.error,/60 دقيقة/);
  // exactly at the lock moment is already locked; one minute before is open
  ({slots}=await mkEdit({scheduled_for:new Date(Date.now()+60*60000-1000).toISOString()})); r=await post('sched_area',{area_id:'a3'},14); assert.equal(r.status,409);
  ({slots}=await mkEdit({scheduled_for:new Date(Date.now()+62*60000).toISOString()})); r=await post('sched_area',{area_id:'a3'},15); assert.equal(r.status,200,JSON.stringify(r.json));
  await mkEdit(); r=await post('sched_time',{scheduled_for:slots[1].time,order_number:'009'},16); assert.equal(r.status,404);
});
test('scheduled change: the lock minutes are a setting (edit_lock_min), default 60',async()=>{
  assert.equal(S.getSettings({}).edit_lock_min,60);
  assert.equal(S.getSettings({scheduling:{edit_lock_min:120}}).edit_lock_min,120);
  assert.equal(S.getSettings({scheduling:{edit_lock_min:'x'}}).edit_lock_min,60);
});
test('scheduled change of time: same booking rules and same operating day; staff is told',async()=>{
  const {slots,other}=await mkEdit();
  // slots the customer can pick = same day only, never his current time
  let r=await call(orders,'GET','/api/orders?action=sched_slots&phone='+PHE+'&order_number=001',null,{'x-forwarded-for':'8.8.8.21',...tokE()});
  assert.equal(r.status,200); assert.ok(r.json.data.length>0); assert.ok(r.json.data.every(x=>x.date===slots[0].date&&x.time!==slots[0].time));
  // good change
  r=await post('sched_time',{scheduled_for:slots[1].time},22); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(DB.orders[0].scheduled_for,new Date(slots[1].time).toISOString()); assert.match(DB.orders[0].notes,/غيّر الميعاد/);
  // same time again / a time in another operating day / outside the window / a full slot / too soon
  r=await post('sched_time',{scheduled_for:slots[1].time},23); assert.equal(r.status,400);
  if(other){ r=await post('sched_time',{scheduled_for:other.time},24); assert.equal(r.status,400); assert.match(r.json.error,/نفس يوم التشغيل/); assert.equal(DB.orders[0].scheduled_for,new Date(slots[1].time).toISOString()); }
  r=await post('sched_time',{scheduled_for:new Date(new Date(slots[1].time).getTime()+7*60000).toISOString()},25); assert.equal(r.status,400);
  r=await post('sched_time',{scheduled_for:new Date(Date.now()+10*60000).toISOString()},26); assert.equal(r.status,400);
  r=await post('sched_time',{scheduled_for:'garbage'},27); assert.equal(r.status,400);
  const cap=S.getSettings({}).capacity; DB.orders.push(...Array.from({length:cap},(_,i)=>({id:'f'+i,customer_id:'z',is_scheduled:true,scheduled_for:new Date(slots[2].time).toISOString(),order_status:'new',branch_id:'b1'})));
  r=await post('sched_time',{scheduled_for:slots[2].time},28); assert.equal(r.status,400); assert.match(r.json.error,/اتملى/);
});
test('scheduled change of time: if staff received the order in the meantime nothing is written',async()=>{
  const {slots}=await mkEdit();
  DB.__onOrderPatch=()=>{DB.orders[0].order_status='preparing';};
  const r=await post('sched_time',{scheduled_for:slots[1].time},31); assert.equal(r.status,409); assert.equal(DB.orders[0].scheduled_for,slots[0].time);
});
test('scheduled change of area: fee and total are recomputed on the server; wrong branch / inactive / same / pickup / online are refused',async()=>{
  await mkEdit();
  let r=await post('sched_area',{area_id:'a3',address:'عنوان جديد 5'},41); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.delivery_fee,35); assert.equal(r.json.total,200+35-10);
  assert.equal(DB.orders[0].area_id,'a3'); assert.equal(DB.orders[0].delivery_fee,35); assert.equal(DB.orders[0].total,225); assert.equal(DB.orders[0].address,'عنوان جديد 5'); assert.match(DB.orders[0].notes,/غيّر المنطقة إلى Area 3/);
  r=await post('sched_area',{area_id:'a3'},42); assert.equal(r.status,400);                 // same area
  r=await post('sched_area',{area_id:'a2'},43); assert.equal(r.status,400);                 // other branch
  r=await post('sched_area',{area_id:'a4'},44); assert.equal(r.status,423);                 // inactive
  r=await post('sched_area',{area_id:'zzz'},45); assert.equal(r.status,400);                // unknown
  await mkEdit({order_type:'pickup',area_id:null,delivery_fee:0,total:190}); r=await post('sched_area',{area_id:'a3'},46); assert.equal(r.status,400);
  await mkEdit(); DB.payment_methods.push({id:'pO',type:'online',active:true}); DB.orders[0].payment_method_id='pO';
  r=await post('sched_area',{area_id:'a3'},47); assert.equal(r.status,409); assert.equal(DB.orders[0].area_id,'a1');
  // discount never goes above the items total
  await mkEdit({discount:500,total:20}); r=await post('sched_area',{area_id:'a3'},48); assert.equal(r.json.total,35);
});
test('scheduled edit / add: prices come from the database, the customer cannot touch notes or other orders lines, online-paid orders keep their items',async()=>{
  await mkEdit();
  let r=await post('sched_edit',{items:[{line_id:'li1',qty:1},{id:'m2',kind:'menu',qty:1,size_id:'s8',price:1}],notes:'HACK'},51); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(r.json.subtotal,100+30); assert.equal(r.json.total,130+20-10);
  assert.ok(WRITES.some(w=>w.table==='order_items'&&Array.isArray(w.body)&&w.body[0].price_snapshot===30));
  assert.ok(WRITES.some(w=>w.table==='order_items'&&w.patch&&w.patch.qty===1));
  assert.ok(!DB.orders[0].notes.includes('HACK')); assert.match(DB.orders[0].notes,/عدّل الأصناف/);
  r=await post('sched_edit',{items:[{line_id:'someone-elses',qty:1}]},52); assert.equal(r.status,400);
  r=await post('sched_edit',{items:[{line_id:'li1',qty:0}]},53); assert.equal(r.status,400); assert.match(r.json.error,/صنف واحد/);   // never an empty order
  r=await post('sched_edit',{},54); assert.equal(r.status,400);
  r=await post('sched_edit',{items:[{id:'m3',kind:'menu',qty:1}]},55); assert.equal(r.status,423);   // stopped item
  await mkEdit(); DB.payment_methods.push({id:'pO',type:'online',active:true}); DB.orders[0].payment_method_id='pO';
  r=await post('sched_edit',{items:[{line_id:'li1',qty:1}]},56); assert.equal(r.status,409);
  r=await post('sched_edit',{address:'عنوان تاني 9'},57); assert.equal(r.status,200); assert.equal(DB.orders[0].address,'عنوان تاني 9');
  // menu for the picker: owner only
  await mkEdit(); r=await call(orders,'GET','/api/orders?action=sched_menu&phone='+PHE+'&order_number=001',null,{'x-forwarded-for':'8.8.8.58',...tokE()}); assert.equal(r.status,200); assert.ok(r.json.data.items.length>0);
});
test('tracking by phone: the page learns whether THIS device may still change a scheduled order; an older scheduled order is still listed',async()=>{
  await mkEdit();
  let r=await call(orders,'GET','/api/orders?action=track_by_phone&phone='+PHE,null,{'x-forwarded-for':'8.8.8.61',...tokE()});
  assert.equal(r.status,200); const o=r.json.data[0];
  assert.equal(o.sched.owner,true); assert.equal(o.sched.can_edit,true); assert.equal(o.sched.lock_min,60); assert.ok(o.sched.until);
  assert.equal(o.address,'شارع النصر 12'); assert.equal(o.items[0].id,'li1'); assert.equal(o.payment_method_id,undefined);
  // another device (no token): same list, no edit rights, address masked
  r=await call(orders,'GET','/api/orders?action=track_by_phone&phone='+PHE,null,{'x-forwarded-for':'8.8.8.62'});
  assert.equal(r.json.data[0].sched.can_edit,false); assert.equal(r.json.data[0].sched.owner,false); assert.notEqual(r.json.data[0].address,'شارع النصر 12');
  // locked / received
  DB.orders[0].order_status='preparing'; r=await call(orders,'GET','/api/orders?action=track_by_phone&phone='+PHE,null,{'x-forwarded-for':'8.8.8.63',...tokE()}); assert.equal(r.json.data[0].sched.can_edit,false);
  DB.orders[0].order_status='new'; DB.orders[0].scheduled_for=new Date(Date.now()+20*60000).toISOString();
  r=await call(orders,'GET','/api/orders?action=track_by_phone&phone='+PHE,null,{'x-forwarded-for':'8.8.8.64',...tokE()}); assert.equal(r.json.data[0].sched.can_edit,false); assert.equal(r.json.data[0].sched.locked,true);
});
test('call center timing card: edit_lock_min is read and saved (default 60, other timing values untouched)',async()=>{
  reset(); DB.site_settings=[]; WRITES.length=0;
  let r=await call(callcenter,'GET','/api/callcenter?action=order_timing_get',null,ccAuth()); assert.equal(r.status,200,JSON.stringify(r.json)); assert.equal(r.json.data.edit_lock_min,60);
  r=await call(callcenter,'POST','/api/callcenter?action=order_timing_save',{edit_lock_min:90,prep_min:45},ccAuth()); assert.equal(r.status,200,JSON.stringify(r.json));
  const w=WRITES.find(x=>x.table==='site_settings'); assert.equal(w.body.landing.order_settings.scheduling.edit_lock_min,90); assert.equal(w.body.landing.order_settings.scheduling.prep_min,45); assert.equal(r.json.data.edit_lock_min,90);
});

// ---- phase 1: customer extra/edit request (edit_request) is only for the logged-in owner device ----
test('edit_request: needs the account token; other device / other account is refused; owner is saved as its own row',async()=>{
  reset();
  DB.customers=[{id:'cuA',phone:'01011112222',name:'A'},{id:'cuB',phone:'01033334444',name:'B'}];
  DB.orders=[{id:'oR1',order_number:'Order 05',customer_id:'cuA',branch_id:'b1',order_status:'new'}];
  const tok=id=>({authorization:'Bearer '+lib.issue('customer',id,{phone:id==='cuA'?'01011112222':'01033334444',exp:Date.now()+3600e3})});
  const body={phone:'01011112222',order_number:'#05',text:'زوّد بيبسي'};
  // no token at all (someone who only knows the phone + order number)
  let r=await call(orders,'POST','/api/orders?action=edit_request',body,{});
  assert.equal(r.status,401); assert.equal(r.json.need_login,true);
  assert.equal(WRITES.filter(w=>w.table==='order_requests').length,0);
  // token of ANOTHER account
  r=await call(orders,'POST','/api/orders?action=edit_request',body,tok('cuB'));
  assert.equal(r.status,401);
  assert.equal(WRITES.filter(w=>w.table==='order_requests'||(w.table==='orders'&&w.patch)).length,0);
  // owner
  r=await call(orders,'POST','/api/orders?action=edit_request',body,tok('cuA'));
  assert.equal(r.status,200);
  const w=WRITES.find(x=>x.table==='order_requests'); assert.ok(w); assert.equal(w.body.order_id,'oR1'); assert.equal(w.body.status,'new'); assert.equal(w.body.text,'زوّد بيبسي');
  // a delivered order cannot take requests
  DB.orders[0].order_status='delivered';
  r=await call(orders,'POST','/api/orders?action=edit_request',body,tok('cuA'));
  assert.equal(r.status,409);
});


// ---- phase 2 + 3: customer cancel (window / owner / daily limit) and points reversal ----
const tokC=(id,phone)=>({authorization:'Bearer '+lib.issue('customer',id,{phone,exp:Date.now()+3600e3})});
test('customer_cancel: normal order only in the first 5 minutes (server clock), owner device only, earned points taken back, used points kept',async()=>{
  reset(); DB.__realCustomerPatch=true;
  DB.customers=[{id:'cuA',phone:'01011112222',name:'A',points:100},{id:'cuB',phone:'01033334444',name:'B',points:0}];
  DB.points_ledger=[{customer_id:'cuA',order_id:'oN',branch_id:'b1',delta:-30,reason:'redeem'},{customer_id:'cuA',order_id:'oN',branch_id:'b1',delta:50,reason:'earn_spend'}];
  DB.orders=[{id:'oN',order_number:'Order 07',customer_id:'cuA',branch_id:'b1',order_status:'new',is_scheduled:false,created_at:new Date(Date.now()-2*60000).toISOString()}];
  const url='/api/orders?action=customer_cancel', body={phone:'01011112222',order_number:'#07'};
  let r=await call(orders,'POST',url,body,{}); assert.equal(r.status,401);
  r=await call(orders,'POST',url,body,tokC('cuB','01033334444')); assert.equal(r.status,401);
  assert.equal(DB.orders[0].order_status,'new');
  r=await call(orders,'POST',url,body,tokC('cuA','01011112222')); assert.equal(r.status,200,JSON.stringify(r.json));
  assert.equal(DB.orders[0].order_status,'cancelled'); assert.equal(DB.orders[0].cancelled_by,'customer');
  assert.equal(DB.customers[0].points,50);                       // 100 - 50 earned; the 30 he used are NOT returned
  assert.ok(WRITES.some(w=>w.table==='points_ledger'&&w.body.some(x=>x.reason==='cancel_revoke'&&x.delta===-50)));
  assert.ok(!WRITES.some(w=>w.table==='points_ledger'&&JSON.stringify(w.body).includes('cancel_refund')));
});
test('customer_cancel: after 5 minutes it is refused; admin setting changes the window; 0 = never',async()=>{
  reset(); DB.customers=[{id:'cuA',phone:'01011112222',points:0}];
  DB.orders=[{id:'oN',order_number:'Order 07',customer_id:'cuA',branch_id:'b1',order_status:'new',is_scheduled:false,created_at:new Date(Date.now()-6*60000).toISOString()}];
  const url='/api/orders?action=customer_cancel', body={phone:'01011112222',order_number:'#07'}, h=tokC('cuA','01011112222');
  let r=await call(orders,'POST',url,body,h); assert.equal(r.status,409); assert.equal(DB.orders[0].order_status,'new');
  const S=require('../api/_sched'); assert.equal(S.getSettings({}).cancel_normal_min,5); assert.equal(S.getSettings({scheduling:{cancel_normal_min:10}}).cancel_normal_min,10);
  // out for delivery can never be cancelled by the customer
  DB.orders[0].created_at=new Date().toISOString(); DB.orders[0].order_status='out_for_delivery';
  r=await call(orders,'POST',url,body,h); assert.equal(r.status,409);
});
test('customer_cancel: scheduled order can be cancelled until 60 min before the delivery time',async()=>{
  reset(); DB.customers=[{id:'cuA',phone:'01011112222',points:0}];
  DB.orders=[{id:'oS',order_number:'Order 001',customer_id:'cuA',branch_id:'b1',order_status:'new',is_scheduled:true,scheduled_for:new Date(Date.now()+30*60000).toISOString(),created_at:new Date(Date.now()-3600e3).toISOString()}];
  const url='/api/orders?action=customer_cancel', body={phone:'01011112222',order_number:'#001'}, h=tokC('cuA','01011112222');
  let r=await call(orders,'POST',url,body,h); assert.equal(r.status,409);          // only 30 min left -> too late
  DB.orders[0].scheduled_for=new Date(Date.now()+3*3600e3).toISOString();
  r=await call(orders,'POST',url,body,h); assert.equal(r.status,200); assert.equal(DB.orders[0].order_status,'cancelled');
});
test('daily cancel limit: after 2 full cancels today the next order needs a deposit, whoever cancelled (customer / staff / call center); a rejected receipt is not counted',async()=>{
  reset(); DB.shifts=[{id:'sh1',branch_id:'b1',status:'open',break_started_at:null}]; const now=new Date().toISOString();
  DB.customers=[{id:'cuA',phone:'01011112222',name:'A',points:0,pass_hash:'scrypt:x'}];
  DB.orders=[{id:'c1',customer_id:'cuA',order_status:'cancelled',cancelled_by:'customer',cancelled_at:now},{id:'c2',customer_id:'cuA',order_status:'cancelled',cancelled_by:'staff',cancelled_at:now},{id:'c3',customer_id:'cuA',order_status:'cancelled',cancelled_by:'receipt_rejected',cancelled_at:now}];
  const mk=()=>({customer:{phone:'01011112222',name:'A'},branch_id:'b1',order_type:'pickup',payment_method_id:'p1',items:[{id:'m1',qty:1,size_id:'s0'}]});
  DB.payment_methods.push({id:'p2',type:'online',active:true,name:'تحويل'});
  const dep={deposit:{method_id:'p2',amount:50,receipt:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='}};
  let r=await call(orders,'POST','/api/orders?action=create',mk(),{'x-forwarded-for':'9.9.9.77'});
  assert.equal(r.status,409,JSON.stringify(r.json)); assert.equal(r.json.need_deposit,true); assert.equal(r.json.deposit_reason,'after_cancel');   // 2 counted cancels -> deposit, no more flat refusal
  r=await call(orders,'POST','/api/orders?action=create',{...mk(),...dep},{'x-forwarded-for':'9.9.9.78'}); assert.equal(r.status,200,JSON.stringify(r.json));   // with a deposit it goes through
  DB.orders=[DB.orders.find(o=>o.id==='c1'),DB.orders.find(o=>o.id==='c3')];            // only ONE counted cancel today (the rejected receipt is ignored) -> a normal order, no deposit
  r=await call(orders,'POST','/api/orders?action=create',mk(),{'x-forwarded-for':'9.9.9.79'}); assert.equal(r.status,200,JSON.stringify(r.json));
});
test('points reversal: idempotent, floors at zero, refund only when the call center chooses',async()=>{
  reset(); DB.__realCustomerPatch=true; const {reverseOrderPoints}=require('../api/_orderpoints');
  DB.customers=[{id:'cuA',phone:'x',points:20}];
  DB.points_ledger=[{customer_id:'cuA',order_id:'o1',delta:-30,reason:'redeem'},{customer_id:'cuA',order_id:'o1',delta:50,reason:'earn_spend'}];
  let r=await reverseOrderPoints('o1',{refundUsed:true});
  assert.equal(r.revoked,20); assert.equal(r.refunded,30); assert.equal(DB.customers[0].points,30);   // had only 20 of the 50 left, then +30 refund
  const before=DB.customers[0].points; DB.points_ledger.push({customer_id:'cuA',order_id:'o1',delta:-20,reason:'cancel_revoke'},{customer_id:'cuA',order_id:'o1',delta:30,reason:'cancel_refund'});
  r=await reverseOrderPoints('o1',{refundUsed:true}); assert.equal(r.revoked,0); assert.equal(r.refunded,0); assert.equal(DB.customers[0].points,before);   // second call does nothing
});
