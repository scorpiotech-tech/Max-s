// Deposit settings per branch: site value is the default, a branch may override any of the 7 keys, empty/garbage inherits.
process.env.SUPABASE_URL=process.env.SUPABASE_URL||'http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'x';
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const S=require('../api/_sched');
const os=(over)=>({scheduling:{deposit_limit:1500,vip_amount:8000,vip_days:30,night_start_hour:2,night_end_hour:4,night_min_order:500,night_min_delivery:50,deposit_by_branch:over}});
test('no override / unknown branch / no branch -> the site values',()=>{
  for(const b of ['b1',undefined,null,''])assert.deepStrictEqual(S.depositSettings(os({}),b),{deposit_limit:1500,vip_amount:8000,vip_days:30,night_start_hour:2,night_end_hour:4,night_min_order:500,night_min_delivery:50});
  assert.deepStrictEqual(S.depositSettings({},'b1').deposit_limit,1500);               // defaults when nothing is saved at all
});
test('a branch overrides only the keys it sets; the other branch is untouched',()=>{
  const o=os({b1:{deposit_limit:1000,night_min_order:300},b2:{vip_amount:5000}});
  const a=S.depositSettings(o,'b1'), b=S.depositSettings(o,'b2');
  assert.equal(a.deposit_limit,1000); assert.equal(a.night_min_order,300); assert.equal(a.vip_amount,8000); assert.equal(a.night_start_hour,2);
  assert.equal(b.vip_amount,5000); assert.equal(b.deposit_limit,1500);
  assert.equal(S.depositSettings(o,'b3').deposit_limit,1500);
});
test('0 is a real value (no deposit limit for that branch); empty / null / text / negative / boolean inherit',()=>{
  assert.equal(S.depositSettings(os({b1:{deposit_limit:0}}),'b1').deposit_limit,0);
  const r=S.depositSettings(os({b1:{deposit_limit:'',vip_amount:null,night_min_order:'abc',night_min_delivery:-5,vip_days:true}}),'b1');
  assert.deepStrictEqual([r.deposit_limit,r.vip_amount,r.night_min_order,r.night_min_delivery,r.vip_days],[1500,8000,500,50,30]);
});
test('hours must be 0-23 and vip_days at least 1, otherwise the site value is kept',()=>{
  const r=S.depositSettings(os({b1:{night_start_hour:25,night_end_hour:3.9,vip_days:0.4}}),'b1');
  assert.equal(r.night_start_hour,2); assert.equal(r.night_end_hour,3); assert.equal(r.vip_days,30);
  assert.equal(S.depositSettings(os({b1:{vip_days:'45'}}),'b1').vip_days,45);
});
test('garbage deposit_by_branch shapes never crash',()=>{
  for(const bad of [null,'x',[],5,{b1:null},{b1:'x'},{b1:[]}])assert.doesNotThrow(()=>S.depositSettings(os(bad),'b1'));
});
test('admin: a card per active branch with the 7 fields, empty box deletes the override, hours capped at 23',()=>{
  const a=R('public/admin/js/04-pages.js');
  assert.match(a,/card\('الإيداع لكل فرع'/);
  assert.match(a,/deposit_by_branch/);
  for(const k of S.DEPOSIT_KEYS)assert.ok(a.includes("['"+k+"'"),'admin is missing '+k);
  assert.match(a,/if\(inp\.value===''\)\{delete box\[d\[0\]\]/);
  assert.match(a,/n>23\)return/);
  assert.match(a,/b\.active!==false/);
});
test('call-center timing save keeps the per-branch values (it merges into the existing scheduling object)',()=>{
  assert.match(R('api/callcenter.js'),/const sch=Object\.assign\(\{\},os\.scheduling\|\|\{\},\{/);
});
