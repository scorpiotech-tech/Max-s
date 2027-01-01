const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const v=JSON.parse(fs.readFileSync(path.join(__dirname,'..','vercel.json'),'utf8'));
const entry=v.headers.find(x=>x.source==='/(.*)');
const hdr=k=>{const h=entry.headers.find(x=>x.key===k);return h&&h.value};
const dir=(csp,name)=>(csp.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+' '))||'').split(/\s+/).slice(1);
test('one CSP entry covers every page, and no other entry also sets a CSP (two headers would fight)',()=>{
  assert.ok(entry,'the /(.*) header entry is missing');
  v.headers.filter(x=>x!==entry).forEach(x=>assert.ok(!x.headers.some(h=>/Content-Security-Policy/i.test(h.key)),x.source+' also sets a CSP'));
});
test('CSP is ENFORCED (not report-only) and locks down the dangerous directives',()=>{
  const c=hdr('Content-Security-Policy'); assert.ok(c,'Content-Security-Policy header missing');
  assert.equal(hdr('Content-Security-Policy-Report-Only'),undefined,'no report-only header should be left');
  assert.deepEqual(dir(c,'object-src'),["'none'"]);
  assert.deepEqual(dir(c,'base-uri'),["'self'"]);
  assert.deepEqual(dir(c,'frame-ancestors'),["'self'"]);
  assert.deepEqual(dir(c,'form-action'),["'self'"]);
  assert.deepEqual(dir(c,'connect-src').filter(x=>/^https?:/.test(x)||x==='*'),[],'browser must only call our own /api');
  assert.ok(dir(c,'frame-src').includes("'self'"),"admin live preview uses same-origin iframes");
});
test('scripts: only our own files — no unsafe-inline, no unsafe-eval, no other website',()=>{
  const c=hdr('Content-Security-Policy');
  assert.deepEqual(dir(c,'script-src'),["'self'"]);
});
test('the other security headers are still sent on every page',()=>{
  ['X-Content-Type-Options','X-Frame-Options','Referrer-Policy','Permissions-Policy','Strict-Transport-Security'].forEach(k=>assert.ok(hdr(k),k+' missing'));
});
