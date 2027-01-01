process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');

let DB;
function reset(){
  DB={
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'},
                {id:'m2',name:'Wings',price:80,offer:{},active:true,category_id:'c1'},
                {id:'m3',name:'Cola',price:20,offer:{},active:true,category_id:'c2'}],
    menu_categories:[{id:'c1',active:true},{id:'c2',active:true}],
    item_flavors:[{id:'f1',item_id:'m1',name:'حار',extra_price:0,active:true},{id:'f2',item_id:'m1',name:'عادي',extra_price:0,active:true},
                  {id:'f3',item_id:'m2',name:'حار',extra_price:0,active:true}],
    branch_item_stops:[], branch_spice_stops:[], item_sizes:[], offers:[],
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
const {bulkStop,StopError}=require('../api/_stops');
const {priceItems}=require('../api/_pricing');

test('stop "حار" for one category in one branch: only items that have it, only that branch',async()=>{
  reset();
  const r=await bulkStop({scope:'category',category_id:'c1',what:'hot',active:false,branchId:'b1'});
  assert.equal(r.affected,2);
  assert.deepEqual(DB.branch_spice_stops.map(x=>x.item_id).sort(),['m1','m2']);
  await assert.rejects(()=>priceItems([{id:'m1',qty:1,flavor_id:'f1'}],'b1'),e=>e.status===423&&/حار/.test(e.message));
  await priceItems([{id:'m1',qty:1,flavor_id:'f2'}],'b1');                 // عادي still sold
  await priceItems([{id:'m1',qty:1,flavor_id:'f1'}],'b2');                 // other branch unaffected
});
test('stop "عادي" for the whole menu in all branches (*), then start it again',async()=>{
  reset();
  await bulkStop({scope:'all',what:'normal',active:false,branchId:''});
  assert.deepEqual(DB.branch_spice_stops.map(x=>x.branch_id+'|'+x.item_id+'|'+x.spice),['*|m1|normal']);
  await assert.rejects(()=>priceItems([{id:'m1',qty:1,flavor_id:'f2'}],'b9'),e=>e.status===423);
  await bulkStop({scope:'all',what:'normal',active:true,branchId:''});
  assert.equal(DB.branch_spice_stops.length,0);
  await priceItems([{id:'m1',qty:1,flavor_id:'f2'}],'b9');
});
test('stop chosen items (the item itself): per branch uses branch_item_stops, no branch = all branches',async()=>{
  reset();
  await bulkStop({scope:'items',item_ids:['m1','m3'],what:'item',active:false,branchId:'b1'});
  assert.deepEqual(DB.branch_item_stops.map(x=>x.item_id).sort(),['m1','m3']);
  await bulkStop({scope:'items',item_ids:['m1','m3'],what:'item',active:true,branchId:'b1'});
  assert.equal(DB.branch_item_stops.length,0);
  await bulkStop({scope:'category',category_id:'c2',what:'item',active:false,branchId:''});
  assert.equal(DB.menu_categories.find(c=>c.id==='c2').active,false);
  await bulkStop({scope:'all',what:'item',active:false,branchId:''});
  assert.ok(DB.menu_items.every(i=>i.active===false));
});
test('bad input is rejected with a clear error',async()=>{
  reset();
  await assert.rejects(()=>bulkStop({scope:'items',item_ids:[],what:'item',active:false}),e=>e instanceof StopError&&e.status===400);
  await assert.rejects(()=>bulkStop({scope:'category',what:'item',active:false}),e=>e.status===400);
  await assert.rejects(()=>bulkStop({scope:'category',category_id:'c2',what:'hot',active:false}),e=>e.status===400);   // c2 has no "حار"
});

// ---- "جديد" badge: shared by admin + call center ----
const {setNewBadge}=require('../api/_stops');
test('setNewBadge: pin / hide / auto per item, and global days with validation',async()=>{
  reset(); DB.menu_new_overrides=[]; DB.menu_new_config=[];
  await setNewBadge({item_id:'m1',mode:'pin'});
  await setNewBadge({item_id:'m2',mode:'hide'});
  assert.deepEqual(DB.menu_new_overrides.map(x=>x.item_id+'|'+x.mode).sort(),['m1|pin','m2|hide']);
  await setNewBadge({item_id:'m1',mode:'auto'});
  assert.deepEqual(DB.menu_new_overrides.map(x=>x.item_id),['m2']);
  await setNewBadge({days:30});
  assert.deepEqual(DB.menu_new_config,[{id:1,days:30}]);
  await setNewBadge({days:0});
  assert.deepEqual(DB.menu_new_config,[{id:1,days:0}]);
  await assert.rejects(()=>setNewBadge({days:400}),e=>e.status===400);
  await assert.rejects(()=>setNewBadge({days:-1}),e=>e.status===400);
  await assert.rejects(()=>setNewBadge({item_id:'m1',mode:'weird'}),e=>e.status===400);
  await assert.rejects(()=>setNewBadge({}),e=>e.status===400);
});
