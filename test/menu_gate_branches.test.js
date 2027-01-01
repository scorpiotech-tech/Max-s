const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('menu entry gate is refilled with the real branch list when the server answers',()=>{
  const init=read('public/menu/js/07-init.js'), core=read('public/menu/js/01-core.js');
  // the gate is drawn at once from the local cache (07-init) ...
  assert.match(init,/_startGateDone=true; openEntryGate\('start'\)/);
  // ... so refreshFromServer must redraw it (keeping what was typed) instead of leaving "no branches"
  const i=core.indexOf('async function refreshFromServer');
  assert.ok(i>0);
  const body=core.slice(i);
  assert.match(body,/menuEntry[\s\S]{0,400}classList\.contains\('hidden'\)[\s\S]{0,200}openEntryGate\(/);
});

test('admin look screen no longer shows the two page switch buttons',()=>{
  const look=read('public/admin/js/03-look.js');
  assert.ok(!/segment\(\[\['landing', 'الصفحة الرئيسية'\], \['staff', 'بوابة الموظفين'\]\]/.test(look));
  assert.match(look,/lookPage = 'landing'/);
});
