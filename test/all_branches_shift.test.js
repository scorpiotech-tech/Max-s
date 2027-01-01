'use strict';
// موظف "كل الفروع": شيفته (branch_id = null) بيفتح كل الفروع للعملاء + بيوصله إشعارات الأوردرات + بيستقبل الشكاوى
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const rd=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('openShiftsFor: a branch is covered by its own staff AND by an open all-branches shift',async()=>{
  const lib=require.resolve('../api/_lib'), sh=require.resolve('../api/_shifts'), saved=require.cache[lib], savedSh=require.cache[sh];
  const calls=[];
  require.cache[lib]={id:lib,filename:lib,loaded:true,exports:{sb:async q=>{calls.push(q);
    if(q.includes('branch_id=is.null'))return [{id:'s2',staff_id:'all1'}];
    if(q.includes('branch_id=eq.B1'))return [{id:'s1',staff_id:'b1staff'}];
    return []}}};
  delete require.cache[sh];
  try{
    const S=require('../api/_shifts');
    let r=await S.openShiftsFor('B1'); assert.deepEqual(r.map(x=>x.staff_id).sort(),['all1','b1staff']);
    r=await S.openShiftsFor('B2',{noBreak:true}); assert.deepEqual(r.map(x=>x.staff_id),['all1']);            // a branch with nobody of its own is still staffed by the all-branches employee
    assert.ok(calls.filter(q=>q.includes('break_started_at=is.null')).length>=2);                              // noBreak applies to both queries
  }finally{ if(saved)require.cache[lib]=saved; else delete require.cache[lib]; if(savedSh)require.cache[sh]=savedSh; else delete require.cache[sh]; }
});

test('customer menu / order gate / push / complaints / staff screen all use the all-branches-aware check',()=>{
  assert.match(rd('api/landing.js'),/!staffed\.has\(String\(x\.id\)\)&&!staffed\.has\('null'\)/);
  assert.match(rd('api/orders.js'),/openShiftsFor\(branchId,\{noBreak:true\}\)/);
  assert.match(rd('api/_lib.js'),/openShiftsFor\(o\.branchId\)/);
  assert.match(rd('api/complaints.js'),/openShiftsFor\(branch_id\)/);
  assert.match(rd('api/staff.js'),/SHF\.openShiftsFor\(shBr,\{noBreak:true\}\)/);
});

test('staff stops screen: inline branch picker for an all-branches employee',()=>{
  assert.match(rd('public/staff/index.html'),/id="stopsBranchPick"[^>]*setViewBranch/);
  assert.match(rd('public/staff/js/07-stops.js'),/stopsBranchPick/);
});

test('day start/end: all-branches staff gets the same buttons + API as the general call-center account',()=>{
  const a=rd('api/staff.js');
  assert.match(a,/action==='day_status'[\s\S]{0,200}can_manage:allStaff/);
  assert.match(a,/\(action==='day_end'\|\|action==='day_start'\)&&req\.method==='POST'[\s\S]{0,120}if\(!allStaff\)return fail\(res,403/);
  assert.match(a,/D\.endDay\(who\):await D\.startDay\(who\)/);
  assert.match(rd('public/staff/index.html'),/id="staffDayBar"/);
  const j=rd('public/staff/js/05-reports.js');
  assert.match(j,/function staffDayBar[\s\S]{0,300}!isAllStaff\(\)/);
  assert.match(j,/\u0625\u0646\u0647\u0627\u0621 \u0627\u0644\u064a\u0648\u0645/);   // the day button now lives in the header (before the logo), not in the archive tab
  assert.match(rd('public/staff/index.html'),/id="dayTopBtn"[^>]*staffDayToggle\(\)/);
  assert.match(j,/async function loadArchive\(\)\{staffDayBar\(\);/);
});
