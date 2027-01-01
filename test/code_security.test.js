// Legacy plain-text codes, safe compare, and token revocation when the login code changes.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');

test('checkCode: wrong-length code against a legacy plain-text code returns false, never throws', ()=>{
  assert.equal(lib.checkCode('1','abcdef123'),false);
  assert.equal(lib.checkCode('abcdef123456789','abc'),false);
  assert.equal(lib.checkCode('abcdef123','abcdef123'),true);
  assert.equal(lib.checkCode('x',''),false);
});

test('checkCode: hashed code verifies, wrong one does not', async()=>{
  const h=await lib.hashCode('Good#Code9');
  assert.ok(h.startsWith('scrypt:'));
  assert.equal(lib.checkCode('Good#Code9',h),true);
  assert.equal(lib.checkCode('good#code9',h),false);
});

test('isLegacyCode / upgradeCode: plain-text is re-hashed once, hashed is left alone', async()=>{
  const calls=[]; const real=lib.sb;
  assert.equal(lib.isLegacyCode('plain99'),true);
  assert.equal(lib.isLegacyCode('scrypt:aa:bb'),false);
  assert.equal(lib.isLegacyCode(null),false);
  const keep=await lib.upgradeCode('staff','s1','code','scrypt:aa:bb');
  assert.equal(keep,'scrypt:aa:bb');
  // no DB in tests: the upgrade must fail soft and return the stored value so login still works
  const soft=await lib.upgradeCode('staff','s1','plain99','plain99');
  assert.equal(soft,'plain99');
});

test('codeStamp / stampOk: changing the code kills old tokens; old tokens without a stamp still pass until they expire', async()=>{
  const h1=await lib.hashCode('First#Code1'), h2=await lib.hashCode('Second#Code2');
  const tok={cs:lib.codeStamp(h1)};
  assert.equal(lib.stampOk(tok,{code_hash:h1}),true);
  assert.equal(lib.stampOk(tok,{code_hash:h2}),false);
  assert.equal(lib.stampOk({},{code_hash:h2}),true);
  assert.equal(lib.stampOk(tok,null),false);
  assert.notEqual(lib.codeStamp(h1),lib.codeStamp(h2));
});

test('issue() keeps the stamp inside the signed token', async()=>{
  const h=await lib.hashCode('Stamp#Code3');
  const t=lib.issue('staff','s1',{cs:lib.codeStamp(h)});
  const p=lib.auth({headers:{authorization:'Bearer '+t}},'staff');
  assert.equal(p.cs,lib.codeStamp(h));
});
