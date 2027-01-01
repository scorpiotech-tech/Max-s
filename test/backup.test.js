const test=require('node:test'),assert=require('node:assert'),zlib=require('zlib');
process.env.SUPABASE_URL='http://sb.test';process.env.SUPABASE_SERVICE_ROLE_KEY='k';
const store={};const realFetch=global.fetch;
global.fetch=async(url,opts={})=>{
  const u=String(url),m=opts.method||'GET',R=(st,b)=>({ok:st<300,status:st,json:async()=>b,text:async()=>JSON.stringify(b)});
  if(u.includes('/rest/v1/')){const t=u.split('/rest/v1/')[1].split('?')[0];return t==='branch_flavor_stops'?R(404,{}):R(200,[{id:1,t}])}
  if(u.endsWith('/storage/v1/bucket'))return R(200,{});
  if(u.includes('/object/list/'))return R(200,Object.keys(store).filter(n=>n.startsWith('backup_')).sort().reverse().map(n=>({name:n,metadata:{size:store[n].length},created_at:'2026-01-01'})));
  if(u.includes('/object/sign/'))return R(200,{signedURL:'/storage/v1/object/sign/maxs-backups/x?token=t'});
  const name=u.split('/maxs-backups/')[1];
  if(m==='POST'){store[name]=opts.body;return R(200,{})}
  if(m==='DELETE'){delete store[name];return R(200,{})}
  if(m==='GET'){return store[name]?{ok:true,status:200,json:async()=>JSON.parse(store[name].toString())}:R(404,{})}
};
const BK=require('../api/_backup');
test('run saves one gz file, skips missing tables, tick respects interval/enabled',async()=>{
  const cfg=await BK.run();
  assert.equal(cfg.last_ok,true);
  const f=Object.keys(store).find(n=>n.startsWith('backup_'));
  const data=JSON.parse(zlib.gunzipSync(store[f]).toString());
  assert.ok(data.tables.orders&&data.missing.includes('branch_flavor_stops'));
  assert.equal((await BK.tick()).ran,false);                       // just ran -> not due
  await BK.setConfig({enabled:false,every_days:1});
  const c=JSON.parse(store['_config.json'].toString());c.last_at='2020-01-01T00:00:00Z';store['_config.json']=Buffer.from(JSON.stringify(c));
  assert.equal((await BK.tick()).ran,false);                       // disabled -> never
  await BK.setConfig({enabled:true});
  assert.equal((await BK.tick()).ran,true);                        // enabled + overdue -> runs
});
test('keeps only newest N and validates download names',async()=>{
  await BK.setConfig({keep:2});
  for(let i=0;i<3;i++){store['backup_2020-01-0'+(i+1)+'_0000.json.gz']=Buffer.from('x')}
  await BK.run();
  assert.ok(Object.keys(store).filter(n=>n.startsWith('backup_')).length<=2);
  await assert.rejects(()=>BK.signedUrl('../etc/passwd'));
  assert.ok((await BK.signedUrl('backup_2026-01-01_0000.json.gz')).startsWith('http://sb.test/storage/v1/object/sign/'));
});
