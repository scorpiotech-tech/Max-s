// Plain-text login codes (accounts from before hashing): still accepted once, then converted to a scrypt hash on the first good login.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const lib=require('../api/_lib');
// sb() inside _lib.js talks to Supabase through fetch: record the writes there
const PATCHES=[]; global.fetch=async(url,o={})=>{ if(o.method==='PATCH')PATCHES.push({q:String(url).split('/rest/v1/')[1],body:JSON.parse(o.body)}); return {ok:true,status:200,text:async()=>'[]'}; };

test('checkCode: a hashed code matches only the right code; a legacy plain code still matches (equal length only) and a wrong one does not',async()=>{
  const h=await lib.hashCode('abc123'); assert.ok(h.startsWith('scrypt:'));
  assert.equal(lib.checkCode('abc123',h),true); assert.equal(lib.checkCode('abc124',h),false);
  assert.equal(lib.checkCode('1234567','1234567'),true); assert.equal(lib.checkCode('12345678','1234567'),false); assert.equal(lib.checkCode('x',''),false); assert.equal(lib.checkCode('x',null),false);
});
test('isLegacyCode: only a value that is not "scrypt:..." counts as plain text',async()=>{
  assert.equal(lib.isLegacyCode('1234567'),true); assert.equal(lib.isLegacyCode(await lib.hashCode('abc123')),false); assert.equal(lib.isLegacyCode(null),false); assert.equal(lib.isLegacyCode(''),false);
});
test('upgradeCode: a plain code is replaced by a hash of the same code (one PATCH); an already hashed code is left alone (no write)',async()=>{
  PATCHES.length=0;
  const h=await lib.upgradeCode('staff','s1','1234567','1234567');
  assert.ok(h.startsWith('scrypt:')); assert.equal(PATCHES.length,1); assert.match(PATCHES[0].q,/^staff\?id=eq\.s1/); assert.equal(lib.checkCode('1234567',PATCHES[0].body.code_hash),true);
  PATCHES.length=0; const keep=await lib.hashCode('zzz999'); assert.equal(await lib.upgradeCode('staff','s1','zzz999',keep),keep); assert.equal(PATCHES.length,0);
});
test('the three staff-side logins call upgradeCode on a good login',()=>{
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
  for(const f of ['api/site.js','api/staff.js','api/callcenter.js'])assert.ok(read(f).includes('upgradeCode('),f);
});
test('the one-time script is a dry run unless --apply is passed, and only touches rows that are not hashed',()=>{
  const s=fs.readFileSync(path.join(__dirname,'..','scripts/hash_legacy_codes.js'),'utf8');
  assert.ok(s.includes("process.argv.includes('--apply')")); assert.ok(s.includes('if(!APPLY)continue;')); assert.ok(s.includes('isLegacyCode(r[col])'));
  for(const t of ['admins','staff','callcenter_managers','customers'])assert.ok(s.includes("table:'"+t+"'"),t);
});
