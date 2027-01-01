const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {passProblem}=require('../api/_passrules');
const root=path.join(__dirname,'..');
test('server copy and shared (browser) copy of the password rules are identical',()=>{
  assert.equal(fs.readFileSync(path.join(root,'api/_passrules.js'),'utf8'),fs.readFileSync(path.join(root,'public/shared/password-rules.js'),'utf8'));
});
test('too short / too long',()=>{
  for(const p of ['','12','abc','12345','a1b2c']) assert.match(passProblem(p),/6/,p);
  assert.match(passProblem('a1'.repeat(33)),/64/);
  assert.equal(passProblem(undefined),passProblem(''));
});
test('ordinary rule: only the length is checked, easy passwords are allowed',()=>{
  for(const p of ['111111','123456','654321','abcdef','121212','password','qwerty','112233','000000']) assert.equal(passProblem(p),'',p);
});
test('normal passwords pass',()=>{
  for(const p of ['secret1','newpass1','mypass99','rightpass','Maxs@2026','k9x2m4','تجربة123','h7Gf3w']) assert.equal(passProblem(p),'',p);
});
