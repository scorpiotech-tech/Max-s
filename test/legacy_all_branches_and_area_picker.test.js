const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const rd=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('start_shift: all-branches staff always opens a shift with branch_id null',()=>{
  assert.match(rd('api/staff.js'),/branch_id:allStaff\?null:st\.branch_id,status:'open'/);
});
test('openShiftsFor + landing also count legacy shifts opened on the fake "كل الفروع" branch',()=>{
  assert.match(rd('api/_shifts.js'),/allBranchId/);
  assert.match(rd('api/landing.js'),/staffed\.add\('null'\)/);
});
test('order form: area before address, no default area, one combobox, 25-minute label',()=>{
  const h=rd('public/menu/index.html');
  assert.ok(h.indexOf('id="fArea"')<h.indexOf('id="fAddress"'));
  assert.ok(h.indexOf('id="fAddress"')<h.indexOf('id="fBranch"'));
  assert.match(h,/>خلال 45 دقيقة</);
  assert.match(rd('public/menu/js/05-entry.js'),/etaMinutes\(type\)/);
  assert.match(rd('api/_sched.js'),/eta_pickup_min:25/);
  assert.match(rd('api/callcenter.js'),/eta_delivery_min:eta\(/);
  assert.match(rd('public/admin/js/04-pages.js'),/eta_delivery_min/);
  assert.match(rd('public/call-center/js/02-nav-orders.js'),/eta_pickup_min/);
  assert.match(rd('public/menu/menu.css'),/radio-opt\.active[^}]*background:var\(--red\)!important[^}]*color:#fff!important/);
  const j=rd('public/menu/js/05-entry.js');
  assert.match(j,/area-combo/);
  assert.doesNotMatch(j,/window\._selectedArea=DB\.areas\[0\]\.id/);
  assert.doesNotMatch(j,/window\._selectedArea=list\[0\]\?\.id/);
});
