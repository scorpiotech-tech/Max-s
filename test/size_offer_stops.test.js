process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const {testSB}=require('./_single_branch');
const lib=require('../api/_lib');

let DB;
function reset(){
  DB={
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'z1',item_id:'m1',name:'صغير',extra_price:0,active:true},{id:'z2',item_id:'m1',name:'كبير',extra_price:150,active:true}],
    item_flavors:[{id:'f1',item_id:'m1',name:'بيتزا',extra_price:0,active:true},{id:'f2',item_id:'m1',name:'باربكيو',extra_price:5,active:true}],
    branch_item_stops:[], branch_spice_stops:[], branch_size_stops:[], branch_offer_stops:[], branch_flavor_stops:[], branch_offer_flavor_stops:[],
    offers:[{id:'o1',title:'Combo',price:200,active:true,sizes:[{id:'s1',name:'ميديم',extraPrice:0,active:true},{id:'s2',name:'لارج',extraPrice:260,active:true}],flavors:[]},
            {id:'o2',title:'Plain',price:90,active:true,sizes:[],flavors:[]},
            {id:'o3',title:'Flav',price:120,active:true,sizes:[],flavors:[{id:'g1',name:'حار',extraPrice:0,active:true},{id:'g2',name:'عادي',extraPrice:0,active:true}]}],
    staff:[{id:'u1',name:'Ali',phone:'0100',branch_id:'b1',role:'staff',active:true}],
    shifts:[], branches:[{id:'b1',name:'فرع 1'},{id:'b2',name:'فرع 2'}],
  };
}
const parseIn=v=>v.slice(4,-1).split(',').map(decodeURIComponent);
lib.sb=async(q,o)=>{
  const [table,qs]=String(q).split('?'); const params=new URLSearchParams(qs||'');
  if(o&&o.method==='POST'){ const rows=[].concat(JSON.parse(o.body)); DB[table]=DB[table]||[];
    for(const r of rows){ const keys=({branch_size_stops:['branch_id','size_id'],branch_offer_stops:['branch_id','offer_id','size_id'],branch_flavor_stops:['branch_id','flavor_id'],branch_offer_flavor_stops:['branch_id','offer_id','flavor_id']})[table]||['id']; const ex=DB[table].find(x=>keys.every(c=>x[c]===r[c])); if(ex)Object.assign(ex,r); else DB[table].push({...r}); } return []; }
  if(o&&o.method==='PATCH'){ const b=JSON.parse(o.body); const id=params.get('id'); DB[table].forEach(r=>{ if(id&&id.startsWith('eq.')&&r.id===decodeURIComponent(id.slice(3))) Object.assign(r,b); }); return []; }
  if(o&&o.method==='DELETE'){ DB[table]=DB[table].filter(r=>{ for(const [c,v] of params){ if(v.startsWith('eq.')&&String(r[c])!==decodeURIComponent(v.slice(3)))return true; } return false; }); return []; }
  let rows=DB[table]||[];
  for(const [c,v] of params){ if(['select','order','limit'].includes(c))continue;
    rows=rows.filter(r=>{ if(!(c in r))return true; if(v.startsWith('eq.'))return String(r[c])===decodeURIComponent(v.slice(3)); if(v.startsWith('in.('))return parseIn(v).includes(String(r[c])); return true; }); }
  return JSON.parse(JSON.stringify(rows));
};
lib.getMenu=async()=>({categories:DB.menu_categories,items:DB.menu_items.map(i=>({...i,spice:'none',stoppedIn:[],
  sizes:DB.item_sizes.filter(z=>z.item_id===i.id).map(z=>({id:z.id,name:z.name,active:z.active!==false,stoppedIn:DB.branch_size_stops.filter(x=>x.size_id===z.id).map(x=>x.branch_id)})),
  flavors:DB.item_flavors.filter(f=>f.item_id===i.id).map(f=>({id:f.id,name:f.name,active:f.active!==false,stoppedIn:DB.branch_flavor_stops.filter(x=>x.flavor_id===f.id).map(x=>x.branch_id)}))}))});
const {setSizeStop,setOfferStop,setFlavorStop,setOfferFlavorStop,bulkOfferSpice,StopError}=require('../api/_stops');
const {priceItems}=require('../api/_pricing');
const item=(extra={})=>({id:'m1',qty:1,size_id:'z1',...extra});   // m1 has sizes => a size is mandatory (z1 = base price, extra 0)
const offer=(id,extra={})=>({kind:'offer',id,qty:1,...extra});

test('size stopped in ONE branch: rejected there, still sold in other branches',async()=>{
  reset();
  await setSizeStop({size_id:'z2',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([item({size_id:'z2'})],'b1'),e=>e.status===423&&/كبير/.test(e.message));
  const r=await priceItems([item({size_id:'z2'})],'b2'); assert.equal(r.subtotal,150);
  await priceItems([item({size_id:'z1'})],'b1');                       // the other size is still fine
});
test('size stopped for all branches (*), then started again',async()=>{
  reset();
  await setSizeStop({size_id:'z1',active:false,branchId:''});
  assert.equal(DB.branch_size_stops[0].branch_id,'*');
  for(const b of ['b1','b2']) await assert.rejects(()=>priceItems([item({size_id:'z1'})],b),e=>e.status===423);
  await setSizeStop({size_id:'z1',active:true,branchId:''});
  await priceItems([item({size_id:'z1'})],'b1');
});
test('every size of an item stopped in a branch => the item itself is stopped there',async()=>{
  reset();
  await setSizeStop({size_id:'z1',active:false,branchId:'b1'}); await setSizeStop({size_id:'z2',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([item()],'b1'),e=>e.status===423&&/أحجامه/.test(e.message));
  await priceItems([item()],'b2');
});
test('unknown size is a 404 StopError',async()=>{
  reset();
  await assert.rejects(()=>setSizeStop({size_id:'nope',active:false,branchId:'b1'}),e=>e instanceof StopError&&e.status===404);
});
test('offer stopped in one branch only',async()=>{
  reset();
  await setOfferStop({offer_id:'o2',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([offer('o2')],'b1'),e=>e.status===423);
  const r=await priceItems([offer('o2')],'b2'); assert.equal(r.subtotal,90);
  await setOfferStop({offer_id:'o2',active:true,branchId:'b1'});
  await priceItems([offer('o2')],'b1');
});
test('offer stopped with no branch = offers.active off (all branches, same as before)',async()=>{
  reset();
  await setOfferStop({offer_id:'o2',active:false,branchId:''});
  assert.equal(DB.offers.find(o=>o.id==='o2').active,false);
  await assert.rejects(()=>priceItems([offer('o2')],'b2'),e=>e.status===423);
});
test('one SIZE of an offer stopped in a branch; all sizes stopped => offer stopped',async()=>{
  reset();
  await setOfferStop({offer_id:'o1',size_id:'s2',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([offer('o1',{size_id:'s2'})],'b1'),e=>e.status===423&&/لارج/.test(e.message));
  assert.equal((await priceItems([offer('o1',{size_id:'s2'})],'b2')).subtotal,260);
  assert.equal((await priceItems([offer('o1',{size_id:'s1'})],'b1')).subtotal,200);
  await setOfferStop({offer_id:'o1',size_id:'s1',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([offer('o1')],'b1'),e=>e.status===423&&/أحجامه/.test(e.message));
});
test('offer size that does not exist is rejected',async()=>{
  reset();
  await assert.rejects(()=>setOfferStop({offer_id:'o1',size_id:'zzz',active:false,branchId:'b1'}),e=>e instanceof StopError&&e.status===404);
});

// ---------- flavours (items + offers) ----------
test('item flavour stopped in ONE branch: rejected there, sold elsewhere; all flavours stopped => item stopped',async()=>{
  reset();
  await setFlavorStop({flavor_id:'f2',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([item({flavor_id:'f2'})],'b1'),e=>e.status===423&&/باربكيو/.test(e.message));
  assert.equal((await priceItems([item({flavor_id:'f2'})],'b2')).subtotal,105);
  await priceItems([item({flavor_id:'f1'})],'b1');
  await setFlavorStop({flavor_id:'f1',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([item()],'b1'),e=>e.status===423&&/نكهاته/.test(e.message));
  await setFlavorStop({flavor_id:'f1',active:true,branchId:'b1'});
  await priceItems([item({flavor_id:'f1'})],'b1');
});
test('item flavour stopped for all branches (*)',async()=>{
  reset();
  await setFlavorStop({flavor_id:'f1',active:false,branchId:''});
  assert.equal(DB.branch_flavor_stops[0].branch_id,'*');
  for(const b of ['b1','b2']) await assert.rejects(()=>priceItems([item({flavor_id:'f1'})],b),e=>e.status===423);
  await assert.rejects(()=>setFlavorStop({flavor_id:'nope',active:false,branchId:'b1'}),e=>e instanceof StopError&&e.status===404);
});
test('offer flavour: one flavour stopped in a branch; every flavour stopped => offer stopped',async()=>{
  reset();
  await setOfferFlavorStop({offer_id:'o3',flavor_id:'g1',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([offer('o3',{flavor_id:'g1'})],'b1'),e=>e.status===423&&/حار/.test(e.message));
  await priceItems([offer('o3',{flavor_id:'g2'})],'b1');
  await priceItems([offer('o3',{flavor_id:'g1'})],'b2');
  await setOfferFlavorStop({offer_id:'o3',flavor_id:'g2',active:false,branchId:'b1'});
  await assert.rejects(()=>priceItems([offer('o3')],'b1'),e=>e.status===423&&/نكهاته/.test(e.message));
});
test('bulk "حار" in all offers for one branch, then start it again',async()=>{
  reset();
  const r=await bulkOfferSpice({what:'hot',offer_ids:null,active:false,branchId:'b1'});
  assert.equal(r.affected,1); assert.deepEqual(DB.branch_offer_flavor_stops.map(x=>x.flavor_id),['g1']);
  await assert.rejects(()=>priceItems([offer('o3',{flavor_id:'g1'})],'b1'),e=>e.status===423);
  await bulkOfferSpice({what:'hot',offer_ids:null,active:true,branchId:'b1'});
  assert.equal(DB.branch_offer_flavor_stops.length,0);
});

// ---------- staff: nothing changes before a shift is started (checked on the server) ----------
const staffHandler=require('../api/staff');
function call(action,{method='POST',body={}}={}){
  return new Promise(resolve=>{
    const handlers={};
    const req={url:'/api/staff?action='+action,method,headers:{authorization:'Bearer '+lib.issue('staff','u1')},on:(e,f)=>{handlers[e]=f; if(e==='end'){setImmediate(()=>{handlers.data&&handlers.data(JSON.stringify(body));f()})}}};
    const res={statusCode:200,setHeader(){},end(t){resolve({status:this.statusCode,body:t?JSON.parse(t):{}})}};
    staffHandler(req,res);
  });
}
test('staff cannot change anything before starting a shift (423)',async()=>{
  reset();
  for(const [a,b] of [['stops_set',{item_id:'m1',active:false}],['stops_set',{size_id:'z1',active:false}],['stops_set',{offer_id:'o1',active:false}],['stops_set',{flavor_id:'f1',active:false}],['stops_set',{offer_id:'o3',offer_flavor_id:'g1',active:false}],['stops_set',{offers_spice:'hot',active:false}],
      ['order_confirm',{id:'x',status:'preparing'}],['order_status',{id:'x',status:'delivered'}],['complaint_take',{id:'x'}],['complaint_message',{id:'x',text:'hi'}],['close_complaint',{id:'x'}],['google_review_action',{id:'x',approved:true}],['payment_review',{id:'x',approved:true}]]){
    const r=await call(a,{body:b}); assert.equal(r.status,423,a); assert.match(r.body.error,/ابدأ الشيفت/);
  }
  assert.equal(DB.branch_size_stops.length,0); assert.equal(DB.branch_offer_stops.length,0);
});
test('with an open shift the gate lets the request through (not 423 for "no shift")',async()=>{
  reset(); DB.shifts.push({id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:new Date().toISOString(),break_started_at:null});
  const r=await call('order_confirm',{body:{id:'x',status:'preparing'}});
  assert.ok(!(r.status===423&&/ابدأ الشيفت/.test(r.body.error||'')));
});
test('on break the employee cannot accept a new order',async()=>{
  reset(); DB.shifts.push({id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:new Date().toISOString(),break_started_at:new Date().toISOString()});
  const r=await call('order_confirm',{body:{id:'x',status:'preparing'}});
  assert.equal(r.status,423); assert.match(r.body.error,/استراحة/);
});

// ---------- online payment: receipt first, then the order ----------
test('payment_review: approve keeps the order and confirms payment; reject cancels it; can not be reviewed twice',async()=>{
  reset(); DB.shifts.push({id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:new Date().toISOString(),break_started_at:null});
  DB.orders=[{id:'a',branch_id:'b1',order_status:'new',payment_status:'pending_review'},{id:'b',branch_id:'b1',order_status:'new',payment_status:'pending_review'}];
  const origSb=lib.sb; lib.sb=async(q,o)=>{
    const [t,qs]=String(q).split('?'); if(t!=='orders') return origSb(q,o);
    const id=decodeURIComponent((new URLSearchParams(qs).get('id')||'').replace(/^eq\./,''));
    if(o&&o.method==='PATCH'){const r=DB.orders.find(x=>x.id===id); Object.assign(r,JSON.parse(o.body)); return [JSON.parse(JSON.stringify(r))];}
    const r=DB.orders.filter(x=>!id||x.id===id); return JSON.parse(JSON.stringify(r));
  };
  try{
    const ok=await call('payment_review',{body:{id:'a',approved:true}}); assert.equal(ok.status,200);
    assert.equal(DB.orders[0].payment_status,'confirmed'); assert.equal(DB.orders[0].order_status,'new');
    const no=await call('payment_review',{body:{id:'b',approved:false}}); assert.equal(no.status,200);
    assert.equal(DB.orders[1].payment_status,'rejected'); assert.equal(DB.orders[1].order_status,'cancelled');
    const again=await call('payment_review',{body:{id:'a',approved:false}}); assert.equal(again.status,409);
    assert.equal(DB.orders[0].order_status,'new');
  } finally { lib.sb=origSb; }
});

// ---------- staff "المتوقف" list must really show everything stopped in the employee's branch ----------
testSB('operational: shows size / flavour / offer / offer-flavour / spice stops + stopped areas of MY branch only',async()=>{
  reset();
  DB.branches=[{id:'b1',name:'فرع 1',active:true,show_staff:true},{id:'b2',name:'فرع 2',active:true,show_staff:true}];
  DB.delivery_areas=[{id:'a1',name:'منطقة 1',active:false,branch_id:'b1'},{id:'a2',name:'منطقة 2',active:true,branch_id:'b1'},{id:'a3',name:'منطقة 3',active:false,branch_id:'b2'}];
  DB.branch_spice_stops=[{branch_id:'b1',item_id:'m1',spice:'hot'}];
  await setSizeStop({size_id:'z2',active:false,branchId:'b1'});          // my branch
  await setSizeStop({size_id:'z1',active:false,branchId:'b2'});          // other branch -> must NOT show
  await setFlavorStop({flavor_id:'f1',active:false,branchId:''});        // all branches
  await setOfferStop({offer_id:'o2',active:false,branchId:'b1'});
  await setOfferFlavorStop({offer_id:'o3',flavor_id:'g1',active:false,branchId:'b1'});
  const r=await call('operational',{method:'GET'});
  assert.equal(r.status,200,JSON.stringify(r.body));
  const c=r.body.cms;
  assert.deepEqual(c.size_stops.map(x=>x.size_id),['z2']);
  assert.deepEqual(c.flavor_stops.map(x=>x.flavor_id),['f1']);
  assert.deepEqual(c.offer_stops.map(x=>x.offer_id),['o2']);
  assert.deepEqual(c.offer_flavor_stops.map(x=>x.flavor_id),['g1']);
  assert.deepEqual(c.spice_stops.map(x=>x.spice),['hot']);
  assert.deepEqual(c.delivery_areas.filter(a=>a.active===false).map(a=>a.id),['a1']);   // only my branch's stopped area
});

// ---------- shift history: breaks are recorded and the list is returned ----------
test('shift history: break_start/break_end/end_shift store the break in shifts.breaks and shift_history returns it',async()=>{
  reset(); DB.shifts.push({id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:new Date(Date.now()-3600e3).toISOString(),break_started_at:null,break_seconds:0,breaks:[]});
  const origSb=lib.sb; lib.sb=async(q,o)=>{
    const [t,qs]=String(q).split('?'); if(t!=='shifts') return origSb(q,o);
    if(o&&o.method==='PATCH'){const r=DB.shifts.find(x=>x.status==='open'||x.id==='sh1'); Object.assign(r,JSON.parse(o.body)); return [JSON.parse(JSON.stringify(r))];}
    const p=new URLSearchParams(qs); let rows=DB.shifts.filter(x=>x.staff_id==='u1'); if(p.get('status')==='eq.open')rows=rows.filter(x=>x.status==='open');
    return JSON.parse(JSON.stringify(rows));
  };
  try{
    assert.equal((await call('break_start',{body:{}})).status,200);
    DB.shifts[0].break_started_at=new Date(Date.now()-120e3).toISOString();
    assert.equal((await call('break_end',{body:{}})).status,200);
    assert.equal(DB.shifts[0].breaks.length,1); assert.ok(DB.shifts[0].breaks[0].duration_seconds>=119);
    assert.equal(DB.shifts[0].break_started_at,null);
    const h=await call('shift_history',{method:'GET'}); assert.equal(h.status,200); assert.equal(h.body.data.length,1); assert.equal(h.body.data[0].breaks.length,1);
  } finally { lib.sb=origSb; }
});

// ---------- staff stops page: list + every kind of stop works end-to-end with an open shift ----------
testSB('staff stops_list + stops_set (size, item flavour, offer, offer size, offer flavour) with an open shift',async()=>{
  reset(); DB.shifts.push({id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:new Date().toISOString(),break_started_at:null});
  const orig=lib.sb; const s0=lib.sb;
  const l0=await call('stops_list',{method:'GET'}); assert.equal(l0.status,200,JSON.stringify(l0.body));
  const it=l0.body.items?l0.body.items:(l0.body.categories||[]).flatMap(c=>c.items||[]);
  for(const [body,tbl,n] of [[{size_id:'z2',active:false},'branch_size_stops',1],[{flavor_id:'f2',active:false},'branch_flavor_stops',1],[{offer_id:'o2',active:false},'branch_offer_stops',1],[{offer_id:'o1',offer_size_id:'s2',active:false},'branch_offer_stops',2],[{offer_id:'o3',offer_flavor_id:'g1',active:false},'branch_offer_flavor_stops',1]]){
    const r=await call('stops_set',{body}); assert.equal(r.status,200,JSON.stringify(body)+' '+JSON.stringify(r.body));
    assert.equal(DB[tbl].length,n,tbl); assert.ok(DB[tbl].every(x=>x.branch_id==='b1'),'always the employee own branch');
  }
  const l1=await call('stops_list',{method:'GET'}); assert.equal(l1.status,200);
  const all=JSON.stringify(l1.body);
  assert.ok(all.includes('"off":true'));
  // and starting again removes the row
  assert.equal((await call('stops_set',{body:{size_id:'z2',active:true}})).status,200); assert.equal(DB.branch_size_stops.length,0);
});

// ---------- staff: stop / start delivery areas (own branch only) ----------
testSB('staff areas: list shows my branch areas, stop/start works, another branch area is refused',async()=>{
  reset(); DB.shifts.push({id:'sh1',staff_id:'u1',branch_id:'b1',status:'open',started_at:new Date().toISOString(),break_started_at:null});
  DB.delivery_areas=[{id:'a1',name:'المعادي',active:true,branch_id:'b1'},{id:'a2',name:'الخليفة',active:true,branch_id:'b1'},{id:'a3',name:'مدينة نصر',active:true,branch_id:'b2'}];
  const l=await call('stops_list',{method:'GET'}); assert.equal(l.status,200,JSON.stringify(l.body));
  assert.deepEqual((l.body.areas||[]).map(a=>a.id).sort(),['a1','a2']);
  let r=await call('stops_set',{body:{area_id:'a1',active:false}}); assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(DB.delivery_areas.find(a=>a.id==='a1').active,false);
  r=await call('stops_set',{body:{area_id:'a1',active:true}}); assert.equal(r.status,200);
  assert.equal(DB.delivery_areas.find(a=>a.id==='a1').active,true);
  r=await call('stops_set',{body:{area_id:'a3',active:false}}); assert.equal(r.status,403);
  assert.equal(DB.delivery_areas.find(a=>a.id==='a3').active,true);
});
test('staff areas: blocked before the shift starts',async()=>{
  reset(); DB.delivery_areas=[{id:'a1',name:'المعادي',active:true,branch_id:'b1'}];
  const r=await call('stops_set',{body:{area_id:'a1',active:false}}); assert.equal(r.status,423);
});
