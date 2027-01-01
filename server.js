const http=require('http'),fs=require('fs'),path=require('path'),url=require('url');
const root=path.join(__dirname,'public');
function loadEnv(){const f=path.join(__dirname,'.env');if(!fs.existsSync(f))return;for(const line of fs.readFileSync(f,'utf8').split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);if(m&&!process.env[m[1]])process.env[m[1]]=m[2].replace(/^['"]|['"]$/g,'')}}loadEnv();
const routes={site:require('./api/site'),landing:require('./api/landing'),menu:require('./api/menu'),orders:require('./api/orders'),push:require('./api/push'),reviews:require('./api/reviews'),ratings:require('./api/ratings'),complaints:require('./api/complaints'),callcenter:require('./api/callcenter'),staff:require('./api/staff'),cron:require('./api/cron'),kashier:require('./api/kashier'),integration:require('./api/integration')};
function mime(f){return ({'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.ico':'image/x-icon'})[path.extname(f).toLowerCase()]||'application/octet-stream'}
const server=http.createServer(async(req,res)=>{
  const parsed=url.parse(req.url,true); let p=parsed.pathname;
  if(p.startsWith('/api/')){const name=p.slice(5).replace(/\.js$/,'');const h=routes[name];if(!h){res.statusCode=404;return res.end('Not found')}req.url=parsed.path;return h(req,res)}
  if(p==='/'||p==='/index.html')p='/index.html';
  const safe=path.normalize(p).replace(/^\.\.(\/|\\)/,'');let file=path.join(root,safe);
  let notFound=false;
  if(!fs.existsSync(file)||fs.statSync(file).isDirectory()){
    const map={'/admin':'/admin/index.html','/menu':'/menu/index.html','/staff':'/staff/index.html','/call-center':'/call-center/index.html','/internal':'/internal/index.html','/branch':'/branch/index.html','/complaints':'/complaints/index.html','/track':'/track/index.html'};
    const key=p.length>1?p.replace(/\/+$/,''):p;
    if(map[key]){ file=path.join(root,map[key]); }
    else { notFound=true; file=path.join(root,'/404.html'); }
  }
  fs.readFile(file,(e,data)=>{if(e){res.statusCode=404;return res.end('Not found')}res.statusCode=notFound?404:200;res.setHeader('Content-Type',mime(file));res.end(data)})
});
const port=Number(process.env.PORT||3000);server.listen(port,"127.0.0.1",()=>console.log(`MAXS local server: http://localhost:${port}`));
