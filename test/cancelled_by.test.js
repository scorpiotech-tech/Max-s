// Every way an order can be cancelled records WHO did it (cancelled_by + cancelled_at).
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('helper: only the four known values, falls back to staff, always stamps the time',()=>{
  process.env.SUPABASE_URL=process.env.SUPABASE_URL||'http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'x';
  const C=require('../api/_cancelby');
  assert.deepStrictEqual(C.WHO,['customer','staff','callcenter','receipt_rejected','deposit_rejected','payment_expired']);
  for(const w of C.WHO)assert.strictEqual(C.stamp(w).cancelled_by,w);
  assert.strictEqual(C.stamp('hacker').cancelled_by,'staff');
  assert.ok(!isNaN(Date.parse(C.stamp('staff').cancelled_at)));
  assert.ok(C.missingCol({message:'column orders.cancelled_by does not exist'}));
  assert.ok(!C.missingCol({message:'something else'}));
});
test('staff cancel / not-received goes through the stamp as "staff"',()=>{
  assert.match(R('api/staff.js'),/if\(status==='cancelled'\)await require\('\.\/_cancelby'\)\.patchCancelled\([^)]*\)[^;]*,patch,'staff'\)/);
});
test('rejected receipt is stamped "receipt_rejected" (approve stays a normal patch)',()=>{
  assert.match(R('api/staff.js'),/patchCancelled\([^;]*patch,'receipt_rejected','return=representation'\)/);
});
test('call center cancel is stamped "callcenter"',()=>{
  assert.match(R('api/callcenter.js'),/_cancelby'\)\.patchCancelled\([^;]*order_status:'cancelled'[^;]*'callcenter'\)/);
});
test('customer cancel still stamps "customer" and the daily counter counts every full cancel (customer / staff / call center) but NOT a rejected receipt',()=>{
  const o=R('api/orders.js');
  assert.match(o,/cancelled_by:'customer',cancelled_at:/);
  assert.match(o,/COUNTED_CANCEL_BY=\['customer','staff','callcenter'\];/);
  assert.match(o,/cancelled_by=in\.\(\$\{COUNTED_CANCEL_BY\.join\(','\)\}\)/);
});
test('no other code path writes order_status cancelled without going through the helper',()=>{
  for(const f of fs.readdirSync(path.join(__dirname,'..','api')).filter(x=>x.endsWith('.js')&&x!=='_cancelby.js')){
    const s=R('api/'+f);
    const raw=(s.match(/order_status:'cancelled'/g)||[]).length;
    const ok=(s.match(/cancelled_by:'customer'/g)||[]).length+(s.match(/_cancelby'\)\.patchCancelled/g)||[]).length+(s.match(/\bCB\.patchCancelled\(/g)||[]).length;
    assert.ok(raw<=ok||raw===0,f+' writes a cancel without cancelled_by');
  }
});
