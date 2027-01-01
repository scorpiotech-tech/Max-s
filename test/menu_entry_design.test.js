// شاشة دخول المنيو بالتصميم الجديد: من غير إيموجي، الأيقونات والخطوط موجودة، وكل لون له تحكم في الإدارة.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..'),R=f=>fs.readFileSync(path.join(root,f),'utf8');
const html=R('public/menu/index.html'),gate=html.slice(html.indexOf('id="menuEntry"'),html.indexOf('<!-- Cart sheet -->')),js=R('public/menu/js/05-entry.js'),css=R('public/menu/menu.css'),look=R('public/admin/js/03-look.js');
const EMOJI=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{23E9}-\u{23FA}\u{231A}\u{231B}\u{FE0F}]/u;

test('the entry screen has no emoji anywhere (markup, texts set by script, branch hours)',()=>{
  assert.ok(gate.length>500);
  assert.ok(!EMOJI.test(gate),'emoji left in the entry markup: '+(gate.match(EMOJI)||[])[0]);
  const start=js.indexOf('function openEntryGate'),seg=js.slice(js.lastIndexOf('function',js.indexOf("entryMode=mode==='start'")),js.indexOf("const openBranches"));
  assert.ok(!EMOJI.test(seg),'emoji in the texts openEntryGate sets');
  const br=js.slice(js.indexOf('function _brRow'),js.indexOf('function renderEntryBranchList'));
  assert.ok(!EMOJI.test(br),'emoji in the branch row');
  assert.match(br,/<i class=\\?"br-clk\\?"/,'hours show a drawn clock icon instead of an emoji');
  assert.ok(!EMOJI.test(js.slice(js.indexOf('function renderEntryBranchList'),js.indexOf('function renderEntryBranchList')+900)),'emoji in the loading text');
});
test('the approved texts are in place',()=>{
  assert.match(js,/tt\.textContent='أهلاً بيك في ماكسز'/);
  assert.match(js,/sb\.textContent='سجّل اسمك ورقم هاتفك، واختر الفرع أولًا\. ثم ابدأ بتسجيل الطلب\. يمكنك استكمال باقي بياناتك بعد إتمام الطلب'/);
  assert.match(js,/bt\.textContent='ادخل المنيو'/);
});
test('markup: logo with two side lines, phone and name fields with icons, and the same ids the script relies on',()=>{
  assert.match(gate,/class="entry-brand"[\s\S]*class="eb-line"[\s\S]*id="entryLogo"[\s\S]*class="eb-line"/);
  assert.match(gate,/class="ef-in"><input id="fPhoneEntry"[^>]*data-on-input="lookupEntryCustomer\(\)"><span class="ef-ic"[^>]*><svg/);
  assert.match(gate,/class="ef-in"><input id="fNameEntry"[^>]*><span class="ef-ic"[^>]*><svg/);
  for(const id of ['entryTitle','entrySub','entryHours','entryLookupNote','fBranchEntry','entryBranchList','entryClosed','entryBtn'])assert.ok(gate.includes('id="'+id+'"'),id);
  assert.ok(!/<script|onclick=|oninput=/i.test(gate),'no inline script/handlers (CSP)');
});
test('every colour the design uses is an Admin token with a default, in night and day mode',()=>{
  const used=[...new Set([...css.slice(css.indexOf('5) entry screen')).matchAll(/--c-(entry-[a-z0-9-]+)/g)].map(m=>m[1]))];
  assert.ok(used.length>=9,'tokens used: '+used);
  for(const k of used){
    if(k==='entry-glow')continue;           // already controlled from the "متفرقات" group
    assert.match(look,new RegExp("\\['"+k+"', '[^']+', '#[0-9a-fA-F]{6}'\\]"),'admin has no colour control for '+k);
    assert.match(look,new RegExp("'"+k+"': '#[0-9a-fA-F]{6}'"),'day-mode default missing for '+k);
  }
});
test('the new look beats the older entry rules and keeps the dropdown readable',()=>{
  const blk=css.slice(css.indexOf('5) entry screen'));
  assert.match(blk,/#menuEntry \.entry-card\{[^}]*backdrop-filter:blur/);
  assert.match(blk,/#menuEntry \.ef-in input\{[^}]*background:transparent!important/);
  assert.match(blk,/#menuEntry \.btn-primary\{[^}]*linear-gradient\(180deg,var\(--c-entry-btn/);
  assert.match(blk,/#menuEntry \.br-menu \.br-opt\.active \.br-main small\{color:inherit\}/,'selected branch in the list keeps readable text');
  assert.ok(blk.indexOf('.br-menu .br-opt.active .br-main small')<blk.indexOf('.br-chev'));
});
