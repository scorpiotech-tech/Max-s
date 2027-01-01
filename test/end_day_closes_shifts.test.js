const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs');
const rd=p=>fs.readFileSync(p,'utf8');
test('ending the day closes every open shift (server) and the buttons moved to the header',()=>{
  const d=rd('api/_dayclose.js');
  assert.match(d,/async function closeOpenShifts/);
  assert.match(d,/shifts\?select=[^`']*status=eq\.open/);
  assert.match(d,/summary\.shifts_closed=await closeOpenShifts\(now\)/);
  assert.match(rd('public/call-center/index.html'),/id="dayTopBtn"[^>]*ccDayToggle\(\)/);
  assert.match(rd('public/staff/index.html'),/id="dayTopBtn"[^>]*staffDayToggle\(\)/);
});
test('closed banner is short and shows the home-page hours',()=>{
  const j=rd('public/menu/js/05-entry.js');
  assert.match(j,/cb-row/); assert.match(j,/DB\.hoursMain/);
  assert.match(rd('public/menu/js/01-core.js'),/db\.hoursMain/);
});
