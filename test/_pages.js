// The public pages keep NO inline <script> any more (strict CSP), so their code lives in small files next to the page.
// page(rel) = the page's HTML followed by those extracted scripts, so tests can still assert on "the page's code".
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..');
exports.page=function(rel){
  const p=rel.startsWith('public/')?rel:'public/'+rel;
  const h=fs.readFileSync(path.join(root,p),'utf8');
  const extra=[...h.matchAll(/<script src="(\/(?:track|complaints|internal)\/js\/inline-\d+\.js|\/shared\/home-\d+\.js)"><\/script>/g)]
    .map(m=>fs.readFileSync(path.join(root,'public',m[1]),'utf8'));
  return h+'\n'+extra.join('\n');
};
