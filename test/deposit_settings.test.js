// Item 2: the three deposit settings (deposit limit, important-customer rule, night rule) are saved and read back.
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const SCH=require('../api/_sched');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

test('defaults: deposit 1500, important customer 8000 in 30 days, night 2->4 with order>500 and delivery>50',()=>{
  const S=SCH.getSettings({});
  assert.equal(S.deposit_limit,1500);
  assert.equal(S.vip_amount,8000); assert.equal(S.vip_days,30);
  assert.equal(S.night_start_hour,2); assert.equal(S.night_end_hour,4);
  assert.equal(S.night_min_order,500); assert.equal(S.night_min_delivery,50);
});

test('saved values are read back (and old saved settings without them still get the defaults)',()=>{
  const S=SCH.getSettings({scheduling:{deposit_limit:2000,vip_amount:10000,vip_days:60,night_start_hour:1,night_end_hour:5,night_min_order:600,night_min_delivery:70}});
  assert.deepEqual([S.deposit_limit,S.vip_amount,S.vip_days,S.night_start_hour,S.night_end_hour,S.night_min_order,S.night_min_delivery],[2000,10000,60,1,5,600,70]);
  const old=SCH.getSettings({scheduling:{cancel_daily_limit:3}});
  assert.equal(old.cancel_daily_limit,3); assert.equal(old.deposit_limit,1500);
});

test('0 is kept (0 = rule switched off), bad values fall back',()=>{
  const S=SCH.getSettings({scheduling:{deposit_limit:0,vip_amount:0,night_start_hour:30,night_end_hour:'x',vip_days:0,night_min_order:-5}});
  assert.equal(S.deposit_limit,0); assert.equal(S.vip_amount,0);
  assert.equal(S.night_start_hour,2); assert.equal(S.night_end_hour,4);   // out of range / not a number -> default
  assert.equal(S.vip_days,30);                                            // never 0 days
  assert.equal(S.night_min_order,500);                                    // negative -> default
});

test('decimals in an hour are floored',()=>{
  assert.equal(SCH.getSettings({scheduling:{night_start_hour:2.7}}).night_start_hour,2);
});

test('admin page: the 7 fields sit in the same card as the cancel settings and have matching defaults',()=>{
  const a=read('public/admin/js/04-pages.js');
  for(const k of ['deposit_limit','vip_amount','vip_days','night_start_hour','night_end_hour','night_min_order','night_min_delivery']){
    assert.match(a,new RegExp("schNum\\('[^']+','"+k+"'"),k+' has a field');
    assert.match(a,new RegExp('SCH_DEF=\\{[^}]*'+k+':'),k+' has an admin default');
  }
  assert.ok(a.indexOf("'cancel_daily_limit'")<a.indexOf("'deposit_limit'")&&a.indexOf("'deposit_limit'")<a.indexOf("'prep_min'"),'deposit fields are right after the cancel settings');
});

test('admin defaults equal the server defaults',()=>{
  const a=read('public/admin/js/04-pages.js');
  const def=require('node:vm').runInNewContext('({'+a.match(/SCH_DEF=\{([^}]*)\}/)[1]+'})');   // numbers, booleans and the two status sentences
  const S=SCH.getSettings({});
  for(const k of Object.keys(def))assert.equal(def[k],S[k],k);
});
