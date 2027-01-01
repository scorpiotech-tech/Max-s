// قياس الوقت (Server-Timing) وكاش ملفات المنيو: القياس مبيغيّرش أي رد، والكاش على ملفات صفحة العميل بس.
const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
process.env.SUPABASE_URL='http://fake.supabase';process.env.SUPABASE_SERVICE_ROLE_KEY='x'.repeat(40);process.env.MAXS_TOKEN_SECRET='s'.repeat(32);
const root=path.join(__dirname,'..'),R=f=>fs.readFileSync(path.join(root,f),'utf8');
const {stopwatch}=require('../api/_lib');

test('stopwatch writes a Server-Timing header with each step and a total',()=>{
  const logs=[],keep=console.log;console.log=(...a)=>logs.push(a.join(' '));
  try{
    const h={},res={headersSent:false,setHeader:(k,v)=>{h[k]=v}};
    const t=stopwatch('orders_create');t.mark('checks');t.mark('order row!');t.finish(res);
    assert.match(h['Server-Timing'],/^checks;dur=\d+, order_row_;dur=\d+, total;dur=\d+$/,'step names are sanitised to header-safe tokens');
    assert.match(logs[0],/^timing orders_create checks=\d+, order_row_=\d+, total=\d+$/);
  }finally{console.log=keep}
});
test('stopwatch can never break a request (bad res, headers already sent, no res)',()=>{
  const keep=console.log;console.log=()=>{};
  try{
    const t=stopwatch('x');t.mark('a');
    assert.doesNotThrow(()=>t.finish(null));assert.doesNotThrow(()=>t.finish({}));
    assert.doesNotThrow(()=>t.finish({setHeader(){throw new Error('boom')}}));
    let set=false;t.finish({headersSent:true,setHeader(){set=true}});assert.equal(set,false,'does not touch headers once the response started');
  }finally{console.log=keep}
});
test('order creation is instrumented in order, and the response it returns is untouched',()=>{
  const s=R('api/orders.js');
  const idx=['stopwatch(\'orders_create\')',"_T.mark('checks')","_T.mark('number')","_T.mark('order_row')","_T.mark('items')","_T.mark('points')",'_T.finish(res);\n  return json(res,200,{data:{id:saved.id,order_number:orderNumber,'].map(x=>s.indexOf(x));
  assert.ok(idx.every(i=>i>0),'every mark exists: '+idx);
  assert.deepEqual(idx,[...idx].sort((a,b)=>a-b),'marks appear in execution order');
});
test('menu and landing are timed',()=>{
  assert.match(R('api/menu.js'),/stopwatch\('api_menu'\)[\s\S]*_T\.mark\('db'\)[\s\S]*_T\.finish\(res\)[\s\S]*return json\(res,200,out,'public, s-maxage=3, stale-while-revalidate=5'\)/);
  assert.match(R('api/landing.js'),/stopwatch\('api_landing'\)[\s\S]*_T\.mark\('db'\)[\s\S]*_T\.finish\(res\)[\s\S]*return json\(res,200,_out,'public, s-maxage=3, stale-while-revalidate=5'\)/);
});
test('short cache is set for the customer menu scripts/styles only — never HTML, API, staff, admin or call-center',()=>{
  const v=JSON.parse(R('vercel.json')),rule=src=>v.headers.find(h=>h.source===src);
  for(const src of ['/menu/js/(.*)','/menu/menu.css']){const r=rule(src);assert.ok(r,src);assert.equal(r.headers[0].value,'public, max-age=60, stale-while-revalidate=600')}
  for(const h of v.headers)if(/Cache-Control/i.test(JSON.stringify(h.headers))&&/max-age=60/.test(JSON.stringify(h.headers)))assert.match(h.source,/^\/menu\//,'only /menu assets get the 60s cache: '+h.source);
  assert.ok(!/\/menu\/\(\.\*\)"|menu\/index\.html/.test(JSON.stringify(v.headers.filter(h=>/max-age=60/.test(JSON.stringify(h.headers))))),'the menu HTML page is not cached');
});
