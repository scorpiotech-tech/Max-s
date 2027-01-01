// "عدم الاستلام": the customer did not take the order -> closed as cancelled with a written reason; points follow the normal cancel rules.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('staff API keeps the reason on a cancelled order and still reverses the earned points',()=>{
  const s=R('api/staff.js');
  assert.match(s,/status==='cancelled'&&typeof b\.reason==='string'&&b\.reason\.trim\(\)\)patch\.notes=/);
  assert.match(s,/if\(status==='cancelled'\)await require\('\.\/_orderpoints'\)\.reverseOrderPoints\(b\.id,\{refundUsed:false\}\)/);
});
test('staff: button on the status page and in dispatch, both go through manualNotReceived (needs an open shift, asks reason + confirm)',()=>{
  assert.match(R('public/staff/js/04-orders.js'),/manualNotReceived\('\$\{o\.id\}'\)/);
  assert.match(R('public/staff/js/dispatch.js'),/sdpNotReceived/);
  const f=R('public/staff/js/06-shift-chat.js'); const i=f.indexOf('async function manualNotReceived');
  const body=f.slice(i,f.indexOf('async function manualDelivered'));
  assert.match(body,/needShift\(\)/); assert.match(body,/prompt\(/); assert.match(body,/confirm\(/); assert.match(body,/status:'cancelled'/);
});
test('call center: button only with the cancel permission, only while preparing / out for delivery; uses order_cancel without refunding used points',()=>{
  const n=R('public/call-center/js/02-nav-orders.js');
  assert.ok((n.match(/has\('orders_cancel'\)&&\['preparing','out_for_delivery'\]\.includes\(o\.status\)/g)||[]).length>=2);
  const a=R('public/call-center/js/03-archive-sounds.js');
  assert.match(a,/function notReceived\(id\)[\s\S]*order_cancel[\s\S]*refund_points:false/);
  assert.match(a,/async function cancelOrder\(id\)/);
});
