// Item 4: an order paid online. Customer: only MORE items (+ a new time), difference is cash on delivery. Call center: anything. Branch staff: no item edits.
// Cash orders are never touched by these rules.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const lib=require('../api/_lib');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

let DB, WRITES;
function reset(over){
  WRITES=[];
  DB={
    orders:[{id:'o1',branch_id:'b1',order_status:'new',subtotal:100,delivery_fee:20,discount:0,total:120,notes:'',payment_status:'pending_review',payment_method_id:'pOn',deposit_amount:0,...(over||{})}],
    order_items:[{id:'l1',order_id:'o1',item_id:'m1',name_snapshot:'Burger',price_snapshot:50,qty:2,total:100}],
    payment_methods:[{id:'pOn',type:'online'},{id:'pCash',type:'cash'}],
    menu_items:[{id:'m2',name:'Fries',price:30,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    __noDepositCol:false,
  };
}
lib.sb=async(q,o)=>{
  q=String(q); const table=q.split('?')[0], params=new URLSearchParams(q.split('?')[1]||'');
  if(!o||!o.method||o.method==='GET'){
    if(table==='orders'&&DB.__noDepositCol&&/deposit_amount/.test(params.get('select')||''))throw Object.assign(new Error('column orders.deposit_amount does not exist'),{status:400});
    let rows=DB[table]||[];
    for(const [col,val] of params){
      if(['select','order','limit'].includes(col))continue;
      rows=rows.filter(r=>{ if(!(col in r))return true;
        if(val.startsWith('eq.'))return String(r[col])===decodeURIComponent(val.slice(3));
        if(val.startsWith('in.('))return val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col]));
        return true; });
    }
    return JSON.parse(JSON.stringify(rows));
  }
  const body=o.body?JSON.parse(o.body):null;
  if(o.method==='POST'){ WRITES.push({table,body}); if(table==='order_items')for(const r of [].concat(body))DB.order_items.push({id:'n'+DB.order_items.length,order_id:r.order_id,...r}); return null; }
  const id=decodeURIComponent((q.match(/[?&]id=eq\.([^&]+)/)||[])[1]||'');
  if(o.method==='PATCH'){ WRITES.push({table,patch:body,id}); const r=(DB[table]||[]).find(x=>String(x.id)===id); if(r)Object.assign(r,body); return null; }
  if(o.method==='DELETE'){ WRITES.push({table,deleted:id}); DB[table]=(DB[table]||[]).filter(x=>String(x.id)!==id); return null; }
  return null;
};
const {applyOrderEdit,ONLINE_NO_REDUCE_MSG,ONLINE_STAFF_MSG}=require('../api/_orderedit');
const add=(qty=1)=>({id:'m2',kind:'menu',qty});
const wrote=t=>WRITES.filter(w=>w.table===t);

test('online order: adding an item raises the total, remembers what was paid online, and the difference is cash on delivery',async()=>{
  reset();
  const r=await applyOrderEdit('o1',{items:[add(2)]});          // +2 x 30
  assert.equal(r.ok,true); assert.equal(r.subtotal,160); assert.equal(r.total,180);
  assert.equal(r.paid_online,120); assert.equal(r.cash_due,60);
  assert.equal(DB.orders[0].deposit_amount,120);                // the paid amount is stored once
  assert.match(DB.orders[0].notes,/💵 الفرق كاش عند الاستلام: 60 ج \(مدفوع أونلاين 120 ج\)/);
  assert.equal(wrote('order_items').length,1);
});

test('online order: making an existing line bigger is allowed (it is an increase)',async()=>{
  reset();
  const r=await applyOrderEdit('o1',{items:[{line_id:'l1',qty:3}]});
  assert.equal(r.ok,true); assert.equal(r.total,170); assert.equal(r.cash_due,50);
});

test('online order, customer: lowering a quantity or deleting a line is refused with 409 and NOTHING is written (also when nobody says who is asking)',async()=>{
  for(const [items,opts] of [[[{line_id:'l1',qty:1}],{who:'customer'}],[[{line_id:'l1',qty:0}],{who:'customer'}],[[add(1),{line_id:'l1',qty:1}],undefined],[[{line_id:'l1',qty:1}],{who:'something-else'}]]){
    reset();
    const r=await applyOrderEdit('o1',{items},opts);
    assert.deepEqual(r.err,[409,ONLINE_NO_REDUCE_MSG]);
    assert.equal(WRITES.length,0,JSON.stringify(items));
  }
});

test('online order: a second edit keeps the first paid amount and rewrites the single cash line',async()=>{
  reset();
  await applyOrderEdit('o1',{items:[add(1)]});                  // total 150, cash 30
  const r=await applyOrderEdit('o1',{items:[add(1)]});          // total 180, cash 60
  assert.equal(DB.orders[0].deposit_amount,120); assert.equal(r.cash_due,60);
  assert.equal((DB.orders[0].notes.match(/💵 الفرق كاش/g)||[]).length,1);
  assert.match(DB.orders[0].notes,/60 ج/);
});

test('online order: other notes are kept next to the cash line, and staff notes sent with the edit win',async()=>{
  reset({notes:'بدون بصل'});
  await applyOrderEdit('o1',{items:[add(1)]});
  assert.match(DB.orders[0].notes,/^بدون بصل\n💵/);
  reset({notes:'قديم'});
  await applyOrderEdit('o1',{notes:'جديد',items:[add(1)]});
  assert.match(DB.orders[0].notes,/^جديد\n💵/); assert.ok(!DB.orders[0].notes.includes('قديم'));
});

test('online is also recognised by the payment method alone, and by payment_status alone',async()=>{
  reset({payment_status:'pending',payment_method_id:'pOn'});
  assert.deepEqual((await applyOrderEdit('o1',{items:[{line_id:'l1',qty:1}]})).err,[409,ONLINE_NO_REDUCE_MSG]);
  reset({payment_status:'confirmed',payment_method_id:null});
  assert.deepEqual((await applyOrderEdit('o1',{items:[{line_id:'l1',qty:1}]})).err,[409,ONLINE_NO_REDUCE_MSG]);
});

test('cash order: unchanged — can still lower / delete lines, no deposit_amount, no cash-difference note',async()=>{
  reset({payment_status:'pending',payment_method_id:'pCash'});
  DB.order_items.push({id:'l2',order_id:'o1',item_id:'m2',name_snapshot:'Fries',price_snapshot:30,qty:1,total:30});
  const r=await applyOrderEdit('o1',{items:[{line_id:'l1',qty:1},{line_id:'l2',qty:0}]});
  assert.equal(r.ok,true); assert.equal(r.cash_due,undefined);
  assert.equal(DB.orders[0].deposit_amount,0); assert.ok(!String(DB.orders[0].notes).includes('💵'));
});

test('before the deposit SQL is run: cash edits still work, online item edits say what to run',async()=>{
  reset({payment_status:'pending',payment_method_id:'pCash'}); DB.__noDepositCol=true;
  assert.equal((await applyOrderEdit('o1',{items:[add(1)]})).ok,true);
  reset(); DB.__noDepositCol=true;
  const r=await applyOrderEdit('o1',{items:[add(1)]}); assert.equal(r.err[0],500); assert.match(r.err[1],/2026-10-18_deposit\.sql/); assert.equal(WRITES.length,0);
  reset(); DB.__noDepositCol=true;                               // address-only edit of an online order does not need the column
  assert.equal((await applyOrderEdit('o1',{address:'عنوان جديد'})).ok,true);
});

test('customer API: online orders can load the menu and add items; the area change stays refused; the page shows add + time',()=>{
  const o=read('api/orders.js');
  assert.ok(!/sched_menu'\)\{ if\(online\)return fail/.test(o),'sched_menu no longer refuses online');
  assert.ok(!/items\.length&&online\)return fail/.test(o),'sched_edit no longer refuses online items');
  assert.match(o,/if\(online\)return fail\(res,409,'الدفع أونلاين — كلّم الكول سنتر لتغيير المنطقة'\)/);
  assert.match(o,/cash_due:r\.cash_due/);
});


test('online order, call center: may lower, delete and add; the cash difference or the refund is written in the notes',async()=>{
  reset();
  DB.order_items.push({id:'l2',order_id:'o1',item_id:'m2',name_snapshot:'Fries',price_snapshot:30,qty:1,total:30});
  DB.orders[0].subtotal=130; DB.orders[0].total=150;                         // 100 + 30 + 20 delivery, paid online 150
  let r=await applyOrderEdit('o1',{items:[{line_id:'l2',qty:0}]},{who:'callcenter'});   // delete Fries -> total 120
  assert.equal(r.ok,true); assert.equal(r.total,120); assert.equal(r.cash_due,0); assert.equal(r.refund_due,30);
  assert.equal(DB.orders[0].deposit_amount,150);
  assert.match(DB.orders[0].notes,/↩️ لازم يتردّ للعميل: 30 ج \(مدفوع أونلاين 150 ج، الإجمالي بقى 120 ج\)/);
  assert.ok(!DB.orders[0].notes.includes('💵'));
  r=await applyOrderEdit('o1',{items:[add(3)]},{who:'callcenter'});          // +90 -> total 210, paid 150 -> cash 60, the refund line is gone
  assert.equal(r.cash_due,60); assert.equal(r.refund_due,0);
  assert.match(DB.orders[0].notes,/💵 الفرق كاش عند الاستلام: 60 ج/); assert.ok(!DB.orders[0].notes.includes('↩️'));
});

test('online order, call center: still cannot leave an empty order',async()=>{
  reset(); const r=await applyOrderEdit('o1',{items:[{line_id:'l1',qty:0}]},{who:'callcenter'});
  assert.equal(r.err[0],400); assert.match(r.err[1],/صنف واحد/);
});

test('online order, branch staff: can ADD items (difference is cash on delivery) but cannot lower or delete; address and notes are fine',async()=>{
  reset(); const ok=await applyOrderEdit('o1',{items:[add(1)]},{who:'staff'});
  assert.equal(ok.ok,true); assert.ok(WRITES.length>0);
  for(const items of [[{line_id:'l1',qty:0}],[{line_id:'l1',qty:1}]]){
    reset(); const r=await applyOrderEdit('o1',{items},{who:'staff'});
    assert.ok(r.err&&r.err[0]!==403&&r.err[0]>=400,'reducing is still refused'); assert.equal(WRITES.length,0);
  }
  reset(); const r=await applyOrderEdit('o1',{address:'عنوان جديد',notes:'ملاحظة'},{who:'staff'});
  assert.equal(r.ok,true); assert.equal(DB.orders[0].address,'عنوان جديد'); assert.equal(DB.orders[0].notes,'ملاحظة');
});

test('cash order: customer, staff and call center all keep editing items as before',async()=>{
  for(const who of ['customer','staff','callcenter']){
    reset({payment_status:'pending',payment_method_id:'pCash'});
    const r=await applyOrderEdit('o1',{items:[{line_id:'l1',qty:1},add(1)]},{who});
    assert.equal(r.ok,true,who); assert.equal(r.cash_due,undefined,who); assert.equal(DB.orders[0].deposit_amount,0,who);
  }
});

test('the three API entry points tell applyOrderEdit who is asking',()=>{
  assert.match(read('api/orders.js'),/applyOrderEdit\(o\.id,payload,\{who:'customer'\}\)/);
  assert.match(read('api/staff.js'),/applyOrderEdit\(b\.id,b,\{who:'staff'\}\)/);
  assert.match(read('api/callcenter.js'),/applyOrderEdit\(b\.id,b,\{who:'callcenter'\}\)/);
});

test('customer API: online orders can load the menu and add items; the area change stays refused (it goes to staff as a request)',()=>{
  const o=read('api/orders.js');
  assert.ok(!/sched_menu'\)\{ if\(online\)return fail/.test(o),'sched_menu no longer refuses online');
  assert.ok(!/items\.length&&online\)return fail/.test(o),'sched_edit no longer refuses online items');
  assert.match(o,/if\(online\)return fail\(res,409,'الدفع أونلاين — كلّم الكول سنتر لتغيير المنطقة'\)/);
  assert.match(o,/cash_due:r\.cash_due/);
});

test('track page: online scheduled order keeps the "send a change request" box (that is how the area change reaches staff)',()=>{
  const t=require('./_pages').page('public/track/index.html');
  assert.match(t,/if\(o\.sched&&o\.sched\.can_edit&&!o\.sched\.online\) return ''/);
  assert.match(t,/ابعته كطلب تعديل للفرع/);
});

test('edit dialog: online shows the cash / refund line; noItems hides the steppers and the add box; staff on online orders gets add-only mode, call center only online',()=>{
  const e=read('public/shared/order-edit.js');
  assert.match(e,/opts\.noItems/); assert.match(e,/opts\.online&&oldTot&&tot>oldTot/); assert.match(e,/opts\.online&&oldTot&&tot<oldTot/);
  assert.ok(!/noReduce/.test(e));
  const st=read('public/staff/js/dispatch.js');
  assert.match(st,/online:o\.payment_type==='online'/); assert.match(st,/mode:\(o\.payment_type==='online'/);
  const cc=read('public/call-center/js/02-nav-orders.js');
  assert.match(cc,/online:\['pending_review','confirmed','rejected'\]\.includes\(o\.payment_status\)/); assert.ok(!/noItems/.test(cc),'call center edits online items freely');
});
