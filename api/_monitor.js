// Error monitoring. Set SENTRY_DSN in Vercel env to send errors to Sentry; without it errors just go to the Vercel logs.
// Never throws, never blocks the response, never sends passwords/tokens/request bodies.
function parseDsn(d){try{const u=new URL(d);return {key:u.username,host:u.host,proj:u.pathname.replace(/\//g,'')}}catch(e){return null}}
function report(err,req){
  try{
    const dsn=parseDsn(process.env.SENTRY_DSN||''); if(!dsn)return;
    if(err&&err.status&&err.status<500)return;               // 4xx = user mistakes, not bugs
    const ev={event_id:require('crypto').randomBytes(16).toString('hex'),timestamp:Date.now()/1000,platform:'node',level:'error',
      environment:process.env.VERCEL_ENV||'production',
      exception:{values:[{type:(err&&err.name)||'Error',value:String((err&&err.message)||err).slice(0,500),stacktrace:{frames:String((err&&err.stack)||'').split('\n').slice(1,12).map(l=>({filename:l.trim().slice(0,200)}))}}]},
      request:req?{url:String(req.url||'').split('?')[0],method:req.method}:undefined};
    const env=JSON.stringify({event_id:ev.event_id,sent_at:new Date().toISOString()})+'\n'+JSON.stringify({type:'event'})+'\n'+JSON.stringify(ev);
    fetch(`https://${dsn.host}/api/${dsn.proj}/envelope/`,{method:'POST',headers:{'Content-Type':'application/x-sentry-envelope','X-Sentry-Auth':`Sentry sentry_version=7, sentry_key=${dsn.key}, sentry_client=maxs/1.0`},body:env}).catch(()=>{});
  }catch(e){}
}
module.exports={report};
