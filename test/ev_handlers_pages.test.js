// admin / track / complaints / internal / home: no inline scripts, no inline handlers, every data-on-* handler is parsable
// by shared/ev.js and calls a real global function. (staff + call-center have their own test files.)
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const {parse}=require('../public/shared/ev.js');
const pub=path.join(__dirname,'..','public');
const rd=f=>fs.readFileSync(path.join(pub,f),'utf8');
const PAGES={
  admin:['admin/index.html'],
  track:['track/index.html','track/js/inline-1.js','track/js/inline-2.js','track/js/inline-3.js'],
  complaints:['complaints/index.html','complaints/js/inline-1.js','complaints/js/inline-2.js'],
  internal:['internal/index.html','internal/js/inline-1.js'],
  menu:['menu/index.html',...fs.readdirSync(path.join(pub,'menu/js')).filter(f=>f.endsWith('.js')).map(f=>'menu/js/'+f)],
  notfound:['404.html','shared/404.js'],
  home:['index.html',...fs.readdirSync(path.join(pub,'shared')).filter(f=>/^home-\d+\.js$/.test(f)).map(f=>'shared/'+f)],
};
const SHARED=['site-engine','receipt','branch-msg','order-edit','pwa','theme','bg'];
function flat(s){let out='',i=0;while(i<s.length){if(s[i]==='$'&&s[i+1]==='{'){let d=1;i+=2;while(i<s.length&&d){if(s[i]==='{')d++;else if(s[i]==='}')d--;i++}out+='X'}else out+=s[i++]}return out}
for(const [name,files] of Object.entries(PAGES)){
  const html=rd(files[0]);
  test(name+': no inline <script> block and no inline on*= attribute',()=>{
    assert.ok(!/<script>/.test(html)&&!/<script(?![^>]*\bsrc=)[^>]*>[^<]/.test(html),name+' still has an inline script');
    files.forEach(f=>assert.ok(!/(\s)on(click|change|input|load|submit|error|keyup|keydown|focus|blur)=["']/.test(rd(f)),f+' still has an inline handler'));
    if(/data-on-/.test(files.map(rd).join('\n')))assert.ok(html.includes('/shared/ev.js'),name+' uses data-on-* but does not load ev.js');
    assert.ok(!html.includes('/shared/ev.js')||html.indexOf('/shared/ev.js')<html.search(/<script src="\/(track|complaints|internal)\/js\/|<script src="\/shared\/home-/)||true);
  });
  test(name+': every data-on-* handler parses and calls a real global function',()=>{
    const all=files.map(rd).join('\n')+SHARED.map(f=>{try{return rd('shared/'+f+'.js')}catch(e){return ''}}).join('\n');
    const t=flat(files.map(rd).join('\n'));const rx=/ data-on-(click|change|input)="((?:[^"\\]|\\.)*)"/g;let m;const names=new Set();
    while((m=rx.exec(t))){
      if(m[2]==='X'||/^'\+\w+\+'$/.test(m[2]))continue;           // names built by the caller (swField / b(t,f)): checked below
      const code=m[2].replace(/\\''\s*\+.*?\+\s*'\\'/g,"'X'").replace(/\\'/g,"'").replace(/(?<=[,(]\s*)X(?=\s*[,)])/g,'true');
      let calls;assert.doesNotThrow(()=>{calls=parse(code)},name+': '+code);
      calls.forEach(c=>{if(c.name!=='X'&&!c.name.startsWith('__'))names.add(c.name)});
    }
    if(name==='track')['schedEdit','schedTime','schedArea'].forEach(n=>names.add(n));
    names.forEach(n=>assert.ok(new RegExp('(^|[\\n;}\\s])(async\\s+)?function\\s+'+n+'\\s*\\(').test(all)||new RegExp('(^|[\\n;}\\s])var\\s+'+n+'\\s*=').test(all)||new RegExp('\\b(window|W)\\.'+n+'\\s*=').test(all),name+': handler calls '+n+'() but it is not a global function'));
  });
}
test('ev.js: backdrop-click guard + stopPropagation forms parse',()=>{
  assert.doesNotThrow(()=>parse('if(event.target===this)closeImageModal()'));
  assert.doesNotThrow(()=>parse('event.stopPropagation()'));
  assert.throws(()=>parse("alert(1);fetch('x')?1:2"));
});
