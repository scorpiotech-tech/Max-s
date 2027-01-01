process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');

let DB;
function reset(){
  DB={
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'z1',item_id:'m1',name:'صغير',extra_price:0,active:true},{id:'z2',item_id:'m1',name:'كبير',extra_price:150,active:true}],
    item_flavors:[{id:'f1',item_id:'m1',name:'بيتزا',extra_price:0,active:true},{id:'f2',item_id:'m1',name:'باربكيو',extra_price:5,active:true}],
    category_discounts:[], order_note_stops:[], branch_item_stops:[], branch_spice_stops:[], branch_size_stops:[], branch_offer_stops:[], branch_flavor_stops:[], branch_offer_flavor_stops:[],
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
const D=require('../api/_discounts');
const today=D.cairoToday(), shift=n=>new Date(new Date(today+'T00:00:00Z').getTime()+n*864e5).toISOString().slice(0,10);
const disc=(o={})=>({category_id:'c1',percent:20,start_date:null,end_date:null,branch_id:'*',active:true,...o});

test('helpers: best percent respects dates, branch, active',()=>{
  assert.equal(D.bestPercent([disc()],'b1'),20);
  assert.equal(D.bestPercent([disc({branch_id:'b2'})],'b1'),0);
  assert.equal(D.bestPercent([disc({branch_id:'b2'}),disc({percent:30,branch_id:'b1'})],'b1'),30);
  assert.equal(D.bestPercent([disc({start_date:shift(1)})],'b1'),0);
  assert.equal(D.bestPercent([disc({end_date:shift(-1)})],'b1'),0);
  assert.equal(D.bestPercent([disc({start_date:shift(-1),end_date:shift(1)})],'b1'),20);
  assert.equal(D.bestPercent([disc({active:false})],'b1'),0);
  assert.equal(D.bestPercent([disc({percent:95})],'b1'),0);
});
test('category discount: plain item price is reduced, size price too, flavour extra is NOT discounted',async()=>{
  reset(); DB.category_discounts=[disc()];
  assert.equal((await priceItems([item()],'b1')).subtotal,80);                         // 100 -20%
  assert.equal((await priceItems([item({size_id:'z2'})],'b1')).subtotal,120);          // 150 -20%
  assert.equal((await priceItems([item({flavor_id:'f2'})],'b1')).subtotal,85);         // 80 + 5 extra
  assert.equal((await priceItems([item({qty:3})],'b1')).subtotal,240);
});
test('category discount: only the chosen branch, or all branches (*)',async()=>{
  reset(); DB.category_discounts=[disc({branch_id:'b1'})];
  assert.equal((await priceItems([item()],'b1')).subtotal,80);
  assert.equal((await priceItems([item()],'b2')).subtotal,100);
  DB.category_discounts=[disc({branch_id:'*'})];
  assert.equal((await priceItems([item()],'b2')).subtotal,80);
});
test('category discount: not live outside its dates / when inactive',async()=>{
  reset(); DB.category_discounts=[disc({start_date:shift(1)})]; assert.equal((await priceItems([item()],'b1')).subtotal,100);
  DB.category_discounts=[disc({end_date:shift(-1)})]; assert.equal((await priceItems([item()],'b1')).subtotal,100);
  DB.category_discounts=[disc({active:false})]; assert.equal((await priceItems([item()],'b1')).subtotal,100);
});
test('category discount never stacks with an item offer: the lower price wins',async()=>{
  reset(); DB.category_discounts=[disc({percent:20})];
  DB.menu_items[0].offer={active:true,newPrice:70};                                    // offer 70 beats 80
  assert.equal((await priceItems([item()],'b1')).subtotal,70);
  DB.menu_items[0].offer={active:true,newPrice:90};                                    // 80 beats offer 90
  assert.equal((await priceItems([item()],'b1')).subtotal,80);
});
test('category discount does not touch items of another category or offers',async()=>{
  reset(); DB.category_discounts=[disc({category_id:'c2'})];
  assert.equal((await priceItems([item()],'b1')).subtotal,100);
  DB.category_discounts=[disc()];
  assert.equal((await priceItems([offer('o2')],'b1')).subtotal,90);
});
test('notes stops: branch / category / item / offer, scoped to a branch or *',async()=>{
  reset(); assert.equal((await priceItems([item()],'b1')).noteBlocked,false);
  DB.order_note_stops=[{kind:'category',target_id:'c1',branch_id:'b1'}];
  assert.equal((await priceItems([item()],'b1')).noteBlocked,true);
  assert.equal((await priceItems([item()],'b2')).noteBlocked,false);                  // other branch keeps notes
  DB.order_note_stops=[{kind:'item',target_id:'m1',branch_id:'*'}];
  assert.equal((await priceItems([item()],'b2')).noteBlocked,true);
  assert.equal((await priceItems([offer('o2')],'b2')).noteBlocked,false);            // an offer-only cart is fine
  DB.order_note_stops=[{kind:'offer',target_id:'o2',branch_id:'b1'}];
  assert.equal((await priceItems([offer('o2')],'b1')).noteBlocked,true);
  assert.equal((await priceItems([offer('o1',{size_id:'s1'})],'b1')).noteBlocked,false);
  DB.order_note_stops=[{kind:'branch',target_id:'',branch_id:'b1'}];
  assert.equal((await priceItems([offer('o1',{size_id:'s1'})],'b1')).noteBlocked,true);
  assert.equal(D.notesBlocked([{kind:'item',target:'m9',branch:'*'}],{branchId:'b1',itemIds:['m1']}),false);
});

// ---- Admin > عروض المنيو: one % for the item, applied to the plain price or to EVERY priced size ----
const pOffer=(o={})=>({active:true,percent:10,start:'',end:'',newPrice:0,sizePrices:{},...o});
function sized(){ reset(); DB.menu_items[0].price=60; DB.item_sizes=[
  {id:'zm',item_id:'m1',name:'ميديم',extra_price:60,active:true},{id:'zl',item_id:'m1',name:'لارج',extra_price:80,active:true},{id:'zx',item_id:'m1',name:'اكس لارج',extra_price:100,active:true}]; }
test('item % offer: applies to every priced size',async()=>{
  sized(); DB.menu_items[0].offer=pOffer();
  assert.equal((await priceItems([item({size_id:'zm'})],'b1')).subtotal,54);
  assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,72);
  assert.equal((await priceItems([item({size_id:'zx'})],'b1')).subtotal,90);
});
test('item % offer: plain item (no priced sizes), flavour extra not discounted',async()=>{
  reset(); DB.menu_items[0].offer=pOffer({percent:25});
  assert.equal((await priceItems([item()],'b1')).subtotal,75);
  assert.equal((await priceItems([item({flavor_id:'f2'})],'b1')).subtotal,80);   // 75 + 5
});
test('item % offer: dates, inactive, out-of-range % are ignored',async()=>{
  sized();
  DB.menu_items[0].offer=pOffer({start:shift(1)}); assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,80);
  DB.menu_items[0].offer=pOffer({end:shift(-1)}); assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,80);
  DB.menu_items[0].offer=pOffer({active:false}); assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,80);
  DB.menu_items[0].offer=pOffer({percent:95}); assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,80);
  DB.menu_items[0].offer=pOffer({start:shift(-1),end:shift(1)}); assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,72);
});
test('item % offer + category discount: the lower price wins, never stacked',async()=>{
  sized(); DB.menu_items[0].offer=pOffer({percent:10}); DB.category_discounts=[disc({percent:20})];
  assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,64);      // 80 -20% beats 80 -10%
  DB.category_discounts=[disc({percent:5})];
  assert.equal((await priceItems([item({size_id:'zl'})],'b1')).subtotal,72);      // 80 -10% beats 80 -5%
});

// ---- order lines keep the old price + % off, so staff / call center can show the discount ----
test('lines carry old_price + discount_pct (category %, item % on sizes, no discount => null)',async()=>{
  reset(); DB.category_discounts=[disc({percent:20})];
  let p=await priceItems([item()],'b1'); let l=p.lines[0];
  assert.equal(l.price,80); assert.equal(l.old_price,100); assert.equal(l.discount_pct,20);
  p=await priceItems([item({size_id:'z2',flavor_id:'f2'})],'b1'); l=p.lines[0];
  assert.equal(l.price,125); assert.equal(l.old_price,155); assert.equal(l.discount_pct,20);   // 150-20% + 5 flavour, flavour not discounted
  sized(); DB.menu_items[0].offer=pOffer({percent:10});
  l=(await priceItems([item({size_id:'zl'})],'b1')).lines[0];
  assert.equal(l.price,72); assert.equal(l.old_price,80); assert.equal(l.discount_pct,10);
  reset(); l=(await priceItems([item()],'b1')).lines[0];
  assert.equal(l.old_price,null); assert.equal(l.discount_pct,0);
});

// ---- staff page "العروض المتاحة حاليًا" ----
test('liveDiscounts: categories + items + bundle offers for ONE branch',()=>{
  const menu={categories:[{id:'c1',name:'برجر',active:true},{id:'c2',name:'مشروبات',active:true}],items:[
    {id:'m1',category_id:'c1',name:'Beef',price:60,active:true,stoppedIn:[],offer:{active:true,percent:10},sizes:[{id:'a',name:'ميديم',extraPrice:60,active:true,stoppedIn:[]},{id:'b',name:'لارج',extraPrice:80,active:true,stoppedIn:[]}],catDiscounts:[{percent:20,start:'',end:'',branch:'b1'}]},
    {id:'m2',category_id:'c1',name:'Chicken',price:50,active:true,stoppedIn:['b1'],offer:{},sizes:[],catDiscounts:[{percent:20,start:'',end:'',branch:'b1'}]},
    {id:'m3',category_id:'c2',name:'Cola',price:20,active:true,stoppedIn:[],offer:{active:true,newPrice:15},sizes:[],catDiscounts:[]},
    {id:'m4',category_id:'c2',name:'Old',price:20,active:true,stoppedIn:[],offer:{active:true,percent:10,end:shift(-1)},sizes:[],catDiscounts:[]}]};
  const offers=[{id:'o1',title:'Combo',price:200,active:true,sizes:[{id:'s1',name:'لارج',extraPrice:260,active:true}]},{id:'o2',title:'Stopped',price:90,active:true,sizes:[]},{id:'o3',title:'Off',price:50,active:false,sizes:[]}];
  const r=D.liveDiscounts({menu,offers,offerStops:[{branch_id:'b1',offer_id:'o2',size_id:''}]},'b1');
  assert.deepEqual(r.categories.map(c=>[c.name,c.percent,c.items]),[['برجر',20,1]]);          // m2 is stopped in b1 so only m1 counts
  assert.deepEqual(r.items.map(i=>i.name),['Beef','Cola']);                                     // m4's offer already ended
  assert.deepEqual(r.items[0].sizes.map(z=>[z.name,z.old,z.now]),[['ميديم',60,54],['لارج',80,72]]);
  assert.deepEqual(r.items[1].price,{old:20,now:15});
  assert.deepEqual(r.offers.map(o=>o.title),['Combo']);
  assert.equal(D.liveDiscounts({menu,offers,offerStops:[]},'b2').categories.length,0);          // the category discount is b1 only
});
