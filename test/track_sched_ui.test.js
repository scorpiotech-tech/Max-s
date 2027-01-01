// The customer tracking page: which buttons a scheduled order shows (the server still re-checks every action).
const test=require('node:test'), assert=require('node:assert/strict'); const fs=require('fs'), path=require('path');
const html=require('./_pages').page('public/track/index.html');
const grab=(from,to)=>{const i=html.indexOf(from); assert.ok(i>=0,from); const j=html.indexOf(to,i); assert.ok(j>i,to); return html.slice(i,j);};
const src=grab('function esc(s)','function qs(')+grab('function orderNum(o)','function orderRateHtml')+grab('function fmtT(iso)','function schToast');
const {schedHtml,editReqHtml}=new Function(src+grab('function editReqHtml','function openEditReq')+';return {schedHtml,editReqHtml};')();
const when=new Date(Date.now()+5*3600*1000).toISOString();
const base={order_number:'Order 001',status:'new',is_scheduled:true,scheduled_for:when,order_type:'delivery'};
const sched=(x)=>Object.assign({owner:true,can_edit:true,locked:false,until:when,lock_min:60,online:false,can_change_area:true},x);

test('scheduled order, owner, before the lock: the 4 buttons show (edit, add, time, area) and the plain text-request box is replaced',()=>{
  const h=schedHtml({...base,sched:sched()},false);
  for(const t of ["schedEdit('001','edit')","schedEdit('001','add')","schedTime('001')","schedArea('001')"]) assert.ok(h.includes(t),t);
  assert.equal(editReqHtml({...base,sched:sched()},false),'');
});
test('scheduled order: pickup has no area button; online-paid orders get add-items + time only (no quantity edit, no area)',()=>{
  let h=schedHtml({...base,order_type:'pickup',sched:sched({can_change_area:false})},false); assert.ok(!h.includes('schedArea')); assert.ok(h.includes('schedTime'));
  h=schedHtml({...base,sched:sched({online:true})},false); assert.ok(h.includes('schedTime')); assert.ok(h.includes("'add')")); assert.ok(!h.includes("'edit')")); assert.ok(!h.includes('schedArea'));
});
test('scheduled order: no buttons when not the owner device, when locked, when staff received it, when cancelled, or for normal orders',()=>{
  let h=schedHtml({...base,sched:sched({owner:false,can_edit:false})},false); assert.ok(!h.includes('onclick')); assert.match(h,/كلمة السر/);
  h=schedHtml({...base,sched:sched({can_edit:false,locked:true,until:null})},false); assert.ok(!h.includes('onclick')); assert.match(h,/اتقفل/);
  h=schedHtml({...base,status:'preparing',sched:sched({can_edit:false})},false); assert.ok(!h.includes('onclick')); assert.match(h,/ميعاد التسليم/);
  assert.equal(schedHtml({...base,sched:sched()},true),'');
  assert.equal(schedHtml({order_number:'Order 01',status:'new',is_scheduled:false},false),'');
});
