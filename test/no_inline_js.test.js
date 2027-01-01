// Guard for the strict CSP (script-src 'self'): nothing in public/ may need inline JavaScript.
// Handlers go in markup as data-on-click="fn('x')" (see public/shared/ev.js) or are attached from a .js file.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const pub=path.join(__dirname,'..','public');
function walk(d,out=[]){for(const f of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,f.name);if(f.isDirectory())walk(p,out);else out.push(p)}return out}
const files=walk(pub);const html=files.filter(f=>f.endsWith('.html')),js=files.filter(f=>f.endsWith('.js'));
const rel=f=>path.relative(pub,f);
test('no HTML page has an inline <script> block',()=>{
  html.forEach(f=>{const s=fs.readFileSync(f,'utf8');assert.ok(!/<script(?![^>]*\bsrc=)(?![^>]*type=["']application\/(ld\+)?json)[^>]*>/i.test(s),rel(f)+' has an inline <script>')});
});
test('no HTML/JS file contains an inline on*= attribute handler',()=>{
  const rx=/(\s)on(click|change|input|load|submit|error|keyup|keydown|keypress|focus|blur|mouseover|mouseout|mousedown|mouseup|touchstart|touchend|dblclick|contextmenu|toggle|scroll|wheel|resize|paste|drop|dragover|select|reset|invalid)=["'\\]/;
  [...html,...js].forEach(f=>{const s=fs.readFileSync(f,'utf8');const m=rx.exec(s);assert.ok(!m,rel(f)+' has an inline handler near: '+(m?s.slice(m.index,m.index+60).replace(/\n/g,' '):''))});
});
test('no javascript: URLs and no document.write',()=>{
  [...html,...js].forEach(f=>{const s=fs.readFileSync(f,'utf8');assert.ok(!/javascript:(?!\s)/i.test(s),rel(f)+' has a javascript: URL');assert.ok(!/document\.write\(/.test(s),rel(f)+' uses document.write')});
});
test('every page that uses data-on-* loads shared/ev.js',()=>{
  html.forEach(f=>{const s=fs.readFileSync(f,'utf8');
    const dirJs=js.filter(j=>s.includes('src="/'+rel(j).replace(/\\/g,'/')+'"'));
    const uses=/data-on-/.test(s)||dirJs.some(j=>/data-on-/.test(fs.readFileSync(j,'utf8')));
    if(uses)assert.ok(s.includes('/shared/ev.js'),rel(f)+' uses data-on-* but does not load /shared/ev.js')});
});
