process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');

// tiny fake DB: only the offers table is needed for offer-only carts
const OFFERS=[
  {id:'o1',title:'Combo',price:200,active:true,sizes:[],flavors:[]},
  {id:'o2',title:'Box',price:200,active:true,
    sizes:[{id:'s-big',name:'كبير',extraPrice:250,active:true},{id:'s-same',name:'عادي',extraPrice:0,active:true},{id:'s-off',name:'ضخم',extraPrice:400,active:false}],
    flavors:[{id:'f-hot',name:'حار',extraPrice:10,active:true},{id:'f-off',name:'بيتزا',extraPrice:5,active:false}]},
  {id:'o3',title:'SizeOnly',price:0,active:true,sizes:[{id:'s1',name:'صغير',extraPrice:90,active:true}],flavors:[]},
  {id:'o4',title:'Stopped',price:100,active:false,sizes:[],flavors:[]},
];
lib.sb=async(q)=>{
  const table=String(q).split('?')[0];
  if(table!=='offers')return [];
  const m=String(q).match(/id=in\.\(([^)]*)\)/); const ids=m?decodeURIComponent(m[1]).split(','):[];
  return OFFERS.filter(o=>ids.includes(o.id));
};
const {priceItems,PriceError}=require('../api/_pricing');
const offer=(id,extra={})=>({kind:'offer',id,qty:1,...extra});

test('offer without options keeps its base price',async()=>{
  const r=await priceItems([offer('o1',{qty:2})],null);
  assert.equal(r.subtotal,400); assert.equal(r.lines[0].size,null); assert.equal(r.lines[0].flavor,null);
});
test('priced size replaces base price, flavor adds (same rule as menu items)',async()=>{
  const r=await priceItems([offer('o2',{qty:2,size_id:'s-big',flavor_id:'f-hot'})],null);
  assert.equal(r.lines[0].price,260); assert.equal(r.subtotal,520);
  assert.equal(r.lines[0].size,'كبير'); assert.equal(r.lines[0].flavor,'حار');
});
test('size with 0 extra keeps the base price',async()=>{
  const r=await priceItems([offer('o2',{size_id:'s-same'})],null);
  assert.equal(r.subtotal,200);
});
test('inactive or unknown size/flavor is rejected',async()=>{
  for(const bad of [{size_id:'s-off'},{size_id:'nope'},{flavor_id:'f-off'},{flavor_id:'nope'}]){
    await assert.rejects(priceItems([offer('o2',bad)],null),e=>e instanceof PriceError&&e.status===400);
  }
});
test('offer whose price comes only from sizes needs a size',async()=>{
  const r=await priceItems([offer('o3',{size_id:'s1'})],null); assert.equal(r.subtotal,90);
  await assert.rejects(priceItems([offer('o3')],null),e=>e instanceof PriceError&&e.status===400);
});
test('stopped offer is refused',async()=>{
  await assert.rejects(priceItems([offer('o4')],null),e=>e instanceof PriceError&&e.status===423);
});
test('normOfferOpts cleans admin input',()=>{
  const r=lib.normOfferOpts([{name:' كبير ',extraPrice:'30'},{name:''},null,{id:'x',name:'حار',extra_price:5,active:false}],'size');
  assert.equal(r.length,2); assert.equal(r[0].name,'كبير'); assert.equal(r[0].extraPrice,30); assert.equal(r[0].active,true);
  assert.deepEqual(r[1],{id:'x',name:'حار',extraPrice:5,active:false});
  assert.deepEqual(lib.normOfferOpts(undefined,'size'),[]);
});
