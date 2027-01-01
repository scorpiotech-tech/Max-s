const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const {parse}=require('../public/shared/ev.js');
const pub=path.join(__dirname,'..','public');
const files=['call-center/index.html',...fs.readdirSync(path.join(pub,'call-center/js')).filter(f=>f.endsWith('.js')&&f!=='xlsx-writer.js').map(f=>'call-center/js/'+f)];
const src=files.map(f=>fs.readFileSync(path.join(pub,f),'utf8'));
// replace ${...} template interpolations (balanced, nested allowed) with a harmless literal
function flat(s){let out='',i=0;while(i<s.length){if(s[i]==='$'&&s[i+1]==='{'){let d=1;i+=2;while(i<s.length&&d){if(s[i]==='{')d++;else if(s[i]==='}')d--;i++}out+='X'}else out+=s[i++]}return out}
const handlers=[];
src.forEach((s,k)=>{const rx=/ data-on-(click|change|input)="([^"]*)"/g;let m;const f=flat(s);let g;const rx2=/ data-on-(click|change|input)="((?:[^"\\]|\\.)*)"/g;
  // work on the raw text so ${...} containing quotes is handled: first flatten, then scan
  while((m=rx2.exec(f)))if(m[2]!=='X')handlers.push({file:files[k],attr:m[1],code:m[2].replace(/\\''\s*\+.*?\+\s*'\\'/g,"'X'").replace(/\\'/g,"'").replace(/(?<=[,(]\s*)X(?=\s*[,)])/g,'true')})});
test('call-center page has no inline handlers or inline scripts left',()=>{
  src.forEach((s,k)=>{assert.ok(!/(\s)on(click|change|input|load|submit|error|keyup|keydown)="/.test(s),files[k]+' still has an inline handler')});
  assert.ok(!/<script>/.test(src[0]),'call-center/index.html still has an inline <script> block');
});
test('every call-center data-on- handler parses with the ev.js grammar',()=>{
  assert.ok(handlers.length>60,'expected many handlers, got '+handlers.length);
  handlers.forEach(h=>{assert.doesNotThrow(()=>parse(h.code),h.file+': '+h.code)});
});
test('every function a handler calls is a global function declaration (reachable through window)',()=>{
  const all=src.join('\n')+['site-engine','receipt','branch-msg','order-edit','pwa','theme','bg'].map(f=>{try{return fs.readFileSync(path.join(pub,'shared/'+f+'.js'),'utf8')}catch(e){return ''}}).join('\n');
  const names=new Set();handlers.forEach(h=>parse(h.code).forEach(c=>{if(c.name!=='X'&&!c.name.startsWith('__'))names.add(c.name)}));
  // swField(id,checked,'fnName') builds data-on-change="${fnName}(...)": the names are passed as string literals by the callers
  const rxSw=/swField\([^,]+,[^,]+,\s*'([A-Za-z_$][\w$]*)'/g;let sm;while((sm=rxSw.exec(all)))names.add(sm[1]);
  names.forEach(n=>{
    const ok=new RegExp('(^|[\\n;}\\s])(async\\s+)?function\\s+'+n+'\\s*\\(').test(all)||new RegExp('(^|[\\n;}\\s])var\\s+'+n+'\\s*=').test(all)||new RegExp('\\b(window|W)\\.'+n+'\\s*=').test(all);
    assert.ok(ok,'handler calls '+n+'() but it is not a global function/var/window property');
  });
});
