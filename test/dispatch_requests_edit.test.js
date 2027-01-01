'use strict';
// التوزيع (خرج توصيل -> الأرشيف) + تفضية التزويدات بعد إنهاء اليوم + منيو/عروض/منطقة في تعديل الأوردر + إنشاء كلمة السر من الأوردر
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const rd=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('staff dispatch: out_for_delivery leaves the dispatch list and shows in the archive with the not-received button',()=>{
  const d=rd('public/staff/js/dispatch.js'), a=rd('public/staff/js/05-reports.js');
  assert.match(d,/\['new','preparing'\]\.indexOf\(o\.status\)>-1/);
  assert.doesNotMatch(d,/\['new','preparing','out_for_delivery'\]\.indexOf/);
  assert.match(a,/'delivered','done','cancelled','out_for_delivery'/);
  assert.doesNotMatch(a,/sdpNext\('\$\{esc\(o\.id\)\}','delivered'\)/);   // the archive has no «تم التسليم» button any more
  assert.match(a,/sdpNotReceived\('\$\{esc\(o\.id\)\}'\)/);
});

test('customer requests screens empty after end of day (staff + call center share one cutoff)',()=>{
  const r=rd('api/_orderrequest.js');
  assert.match(r,/business_days\?select=ended_at&status=eq\.closed/);
  assert.match(rd('api/staff.js'),/since=await require\('\.\/_orderrequest'\)\.sinceIso\(\)/);
  assert.match(rd('api/callcenter.js'),/since=await require\('\.\/_orderrequest'\)\.sinceIso\(\)/);
});

test('edit-order dialog: menu + offers + areas come from one server function for staff and call center',()=>{
  assert.match(rd('api/staff.js'),/action==='edit_menu'.*editData/s);
  assert.match(rd('api/callcenter.js'),/action==='edit_menu'[\s\S]{0,400}editData/);
  assert.match(rd('public/call-center/js/02-nav-orders.js'),/api\('edit_menu'/);
  const e=rd('api/_orderedit.js');
  assert.match(e,/areaFee/); assert.match(e,/مدفوع أونلاين — مينفعش تتغيّر المنطقة/);
  assert.match(rd('public/shared/order-edit.js'),/payload\.area_id=areaSel/);
});

test('order without a password sends the customer to the create-password section by itself',()=>{
  const o=rd('public/menu/js/06-order.js');
  assert.match(o,/e\.need_password\)\{ goCreatePassword\(e\.error\); return; \}/);
  assert.match(o,/window\._pwFromOrder/);
});
