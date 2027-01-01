const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const rd=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('restore from the archive puts the order back in dispatch (preparing) and restarts the prep timer so the sweep does not push it out again',()=>{
  for(const f of ['api/staff.js','api/callcenter.js']){
    const s=rd(f), i=s.indexOf("action==='order_restore'"), seg=s.slice(i,i+1200);
    assert.match(seg,/order_status:'preparing'/,f); assert.match(seg,/preparing_started_at:new Date\(\)/,f); assert.match(seg,/out_for_delivery_at:null/,f);
    assert.match(seg,/in\.\(delivered,done,out_for_delivery\)/,f);
  }
  assert.match(rd('public/staff/js/05-reports.js'),/'delivered','done','out_for_delivery'\]\.includes\(o\.status\)/);
});
test('complaints branch list hides the fake "كل الفروع" branch',()=>{
  assert.match(rd('api/complaints.js'),/!=='كل الفروع'/);
});
test('deposit sheet: no typed amount, request carries method + receipt only',()=>{
  const j=rd('public/menu/js/06-order.js');
  assert.doesNotMatch(j,/id=\\"depAmount\\"/); assert.match(j,/window\._deposit=\{method_id:window\._depMethod,receipt:window\._depReceipt\}/);
});
test('cart: session-only storage, delete line, delete whole order; notes box sits before the discount block; search is an icon',()=>{
  const st=rd('public/menu/js/02-state.js'); assert.match(st,/sessionStorage\.setItem\('maxs_cart'/); assert.doesNotMatch(st,/localStorage\.setItem\('maxs_cart'/);
  const c=rd('public/menu/js/04-cart.js'); assert.match(c,/function removeLine/); assert.match(c,/function clearCartAll/); assert.match(c,/removeLine\('\$\{c\.lineId\}'\)/);
  const h=rd('public/menu/index.html'); assert.ok(h.indexOf('id="cartNotes"')<h.indexOf('id="discountOptions"')); assert.doesNotMatch(h,/id="cartNotes"[^>]*placeholder/);
  assert.match(h,/id="searchToggle"/); assert.match(rd('public/menu/js/03-render.js'),/function toggleSearch/);
});
