// Writes public/version.json: a fingerprint of every file that matters (api/*.js, pages, vercel.json ...).
// Run `node scripts/stamp.js` right before each deploy. After deploying, open https://YOUR-SITE/version.json
// and compare "build" with the one printed here: same build = the live site is running exactly these files.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=path.join(__dirname,'..');
const want=[];
function walk(dir){for(const n of fs.readdirSync(dir)){const f=path.join(dir,n);const st=fs.statSync(f);if(st.isDirectory()){if(!['node_modules','.git','.vercel','.vscode','scripts'].includes(n))walk(f)}else want.push(f)}}
walk(root);
const skip=new Set(['public/version.json']);
const files={};
for(const f of want.sort()){
  const rel=path.relative(root,f).split(path.sep).join('/');
  if(skip.has(rel)||/\.(md|zip)$/i.test(rel)||/^public\/shared\/assets\//.test(rel))continue;   // notes and uploaded pictures don't change behaviour
  files[rel]=crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0,12);
}
const build=crypto.createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0,12);
fs.writeFileSync(path.join(root,'public/version.json'),JSON.stringify({build,files},null,1));
console.log('build:',build,'('+Object.keys(files).length+' files)');
