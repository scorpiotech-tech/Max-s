process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');

let DB;
function reset(){
  DB={
    menu_items:[{id:'m1',name:'Burger',price:0,offer:{},active:true,category_id:'c1'},   // sized, menu price 0 => priced by size
                {id:'m2',name:'Wings',price:0,offer:{},active:true,category_id:'c1'},     // sized, spice normal+hot
                {id:'m3',name:'Water',price:0,offer:{},active:true,category_id:'c2'},     // NOT sized, price 0 => untouched
                {id:'m4',name:'Zero',price:0,offer:{},active:true,category_id:'c2'}],     // sized but every size has no price
    menu_categories:[{id:'c1',active:true},{id:'c2',active:true}],
    item_flavors:[{id:'spice-normal-m2',item_id:'m2',name:'عادي',extra_price:0,active:true},{id:'spice-hot-m2',item_id:'m2',name:'حار',extra_price:0,active:true}],
    branch_item_stops:[], branch_spice_stops:[], offers:[],
    item_sizes:[{id:'s1',item_id:'m1',name:'Single',extra_price:50,active:true},{id:'s2',item_id:'m1',name:'Double',extra_price:80,active:true},
                {id:'s3',item_id:'m2',name:'6pc',extra_price:90,active:true},
                {id:'s4',item_id:'m4',name:'Only',extra_price:0,active:true}],
  };
}
const parseIn=v=>v.slice(4,-1).split(',').map(decodeURIComponent);
lib.sb=async(q,o)=>{
  const [table,qs]=String(q).split('?'); const params=new URLSearchParams(qs||'');
  if(o&&o.method==='POST'){ const parsed=JSON.parse(o.body); const rows=Array.isArray(parsed)?parsed:[parsed]; DB[table]=DB[table]||[]; for(const r of rows){ const k=['id','branch_id','item_id','spice'].filter(c=>c in r); const ex=DB[table].find(x=>k.every(c=>x[c]===r[c])); if(ex) Object.assign(ex,r); else DB[table].push(r); } return null; }
  if(o&&o.method==='PATCH'){ const b=JSON.parse(o.body); for(const [c,v] of params){ if(c==='id'&&v.startsWith('in.(')){ DB[table].forEach(r=>{ if(parseIn(v).includes(r.id)) Object.assign(r,b); }); } if(c==='id'&&v.startsWith('eq.')){ DB[table].forEach(r=>{ if(r.id===decodeURIComponent(v.slice(3))) Object.assign(r,b); }); } } return []; }
  if(o&&o.method==='DELETE'){
    DB[table]=DB[table].filter(r=>{ for(const [c,v] of params){ if(v.startsWith('eq.')&&String(r[c])!==decodeURIComponent(v.slice(3)))return true; if(v.startsWith('in.(')&&!parseIn(v).includes(String(r[c])))return true; } return false; });
    return [];
  }
  let rows=DB[table]||[];
  for(const [c,v] of params){ if(['select','order','limit'].includes(c))continue; rows=rows.filter(r=>{ if(!(c in r))return true; if(v.startsWith('eq.'))return String(r[c])===decodeURIComponent(v.slice(3)); if(v.startsWith('in.('))return parseIn(v).includes(String(r[c])); return true; }); }
  return JSON.parse(JSON.stringify(rows));
};
lib.getMenu=async()=>({categories:DB.menu_categories,items:DB.menu_items.map(i=>({...i,category_id:i.category_id,spice:'none',flavors:DB.item_flavors.filter(f=>f.item_id===i.id).map(f=>({id:f.id,name:f.name}))}))});
const {priceItems}=require('../api/_pricing');

test('sized item: no size_id is rejected, with a size it is priced by the size (not the 0 menu price)',async()=>{
  reset();
  await assert.rejects(()=>priceItems([{id:'m1',qty:1}],'b1'),e=>e.status===400&&/الحجم/.test(e.message));
  const p=await priceItems([{id:'m1',qty:2,size_id:'s2'}],'b1');
  assert.equal(p.subtotal,160);
});

test('sized item whose chosen size resolves to price 0 is rejected',async()=>{
  reset();
  await assert.rejects(()=>priceItems([{id:'m4',qty:1,size_id:'s4'}],'b1'),e=>e.status===400);
});

test('item with NO sizes and price 0 is left alone',async()=>{
  reset();
  const p=await priceItems([{id:'m3',qty:1}],'b1');
  assert.equal(p.subtotal,0);
});

test('عادي/حار is mandatory for any item that offers it, sized or not, for every caller',async()=>{
  reset();
  await assert.rejects(()=>priceItems([{id:'m2',qty:1,size_id:'s3'}],'b1'),e=>e.status===400&&/عادي أو حار/.test(e.message));
  const a=await priceItems([{id:'m2',qty:1,size_id:'s3',flavor:'حار'}],'b1');
  assert.equal(a.subtotal,90);
  const b=await priceItems([{id:'m2',qty:1,size_id:'s3',flavor:'عادي'}],'b1');
  assert.equal(b.subtotal,90);
  await assert.rejects(()=>priceItems([{id:'m2',qty:1}],'b1'),e=>e.status===400&&/الحجم/.test(e.message));
  // an item WITHOUT sizes that offers عادي/حار: still mandatory
  DB.item_sizes=DB.item_sizes.filter(z=>z.item_id!=='m2'); DB.menu_items.find(x=>x.id==='m2').price=70;
  await assert.rejects(()=>priceItems([{id:'m2',qty:1}],'b1'),e=>e.status===400&&/عادي أو حار/.test(e.message));
  const c=await priceItems([{id:'m2',qty:1,flavor:'حار'}],'b1'); assert.equal(c.subtotal,70);
});

test('spice the item does not offer is rejected',async()=>{
  reset(); DB.item_flavors=DB.item_flavors.filter(f=>f.id!=='spice-hot-m2');
  await assert.rejects(()=>priceItems([{id:'m2',qty:1,size_id:'s3',flavor:'حار'}],'b1'),e=>e.status===400);
  await priceItems([{id:'m2',qty:1,size_id:'s3',flavor:'عادي'}],'b1');
});
