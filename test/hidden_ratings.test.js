// التقييم المخفي مايدخلش في أي رقم (متوسط المنيو، متوسط الإدارة، توزيع النجوم، لوحة الصحة، نجوم الأصناف)،
// بيتعدّ لوحده («مخفي: X»)، وبيفضل ظاهر في قايمة المتابعة بعلامة. وإظهاره تاني بيرجّعه للأرقام.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const lib=require('../api/_lib');
const VR=require('../api/_visible_ratings');
const A=require('../public/shared/analytics-core.js');

const iso=h=>'2026-10-10T'+h+':00:00.000Z';
// 3 أوردرات متقيّمة: 5 و3 ظاهرين، و1 مخفي. وصنف m1: تقييم 5 ظاهر + تقييم 1 مخفي
const mkDB=(hid)=>({
  orders:[
    {id:'o1',order_number:'MX-1',branch_id:'b1',order_type:'delivery',total:100,subtotal:90,delivery_fee:10,discount:0,order_status:'delivered',created_at:iso('10'),business_date:'2026-10-10',customer_id:'c1',rating:5,rating_comment:'تمام',rating_hidden:false},
    {id:'o2',order_number:'MX-2',branch_id:'b1',order_type:'delivery',total:100,subtotal:90,delivery_fee:10,discount:0,order_status:'delivered',created_at:iso('11'),business_date:'2026-10-10',customer_id:'c1',rating:3,rating_comment:'عادي',rating_hidden:false},
    {id:'o3',order_number:'MX-3',branch_id:'b1',order_type:'delivery',total:100,subtotal:90,delivery_fee:10,discount:0,order_status:'delivered',created_at:iso('12'),business_date:'2026-10-10',customer_id:'c1',rating:1,rating_comment:'وحش جدًا',rating_hidden:hid}],
  branches:[{id:'b1',name:'فرع 1'}],customers:[{id:'c1',name:'علي',order_count:3,created_at:iso('09'),points:0}],
  menu_items:[{id:'m1',name:'برجر',category_id:'k1'}],order_items:[{order_id:'o1',item_id:'m1',name_snapshot:'برجر',qty:1,total:100}],
  item_ratings:[{item_id:'m1',customer_id:'c1',stars:5,hidden:false},{item_id:'m1',customer_id:'c2',stars:1,hidden:hid}]});
// الموك بيرجّع الصفوف كلها (من غير أي فلترة في الاستعلام) عشان نتأكد إن الفلترة بتحصل في الكود المشترك
const mock=DB=>{
  const run=async q=>{const t=String(q).split('?')[0],pr=new URLSearchParams(String(q).split('?')[1]||''),off=+pr.get('offset')||0,lim=+pr.get('limit')||1e9;return JSON.parse(JSON.stringify((DB[t]||[]).slice(off,off+lim)))};
  lib.sb=run;   // للملفات اللي بتاخد sb من _lib
  global.fetch=async url=>{const rows=await run(String(url).split('/rest/v1/')[1]);return {ok:true,status:200,text:async()=>JSON.stringify(rows)}};   // لـ sb الداخلي في _lib نفسه
};
const fresh=m=>{delete require.cache[require.resolve(m)];return require(m)};
const call=(handler,url)=>new Promise(resolve=>{const req={url,method:'GET',headers:{}},res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}};Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}}))});

test('الفلتر المشترك: بيفصل المخفي ويعدّه، ويرجع للقديم لو عمود الإخفاء لسه مش موجود',async()=>{
  const rows=[{rating:5},{rating:1,rating_hidden:true},{stars:4,hidden:false},{stars:2,hidden:true}];
  assert.equal(VR.visibleRatings(rows).length,2); assert.equal(VR.hiddenCount(rows),2);
  assert.deepEqual(VR.split(null),{visible:[],hidden:[]});
  const seen=[]; const L=await VR.loadWithHidden(async h=>{seen.push(h); if(h)throw new Error('42703'); return [{rating:4}]});
  assert.deepEqual(seen,[true,false]); assert.equal(L.hideReady,false); assert.equal(L.rows.length,1);
});

test('المنيو: متوسط الأوردرات ونجوم الأصناف مايحسبوش المخفي، وإظهاره يرجّعه',async()=>{
  for(const [hid,orders,avg,itemAvg,itemCount] of [[true,2,4,5,1],[false,3,3,3,2]]){
    mock(mkDB(hid)); lib.resetRatingsCache();
    const stats=await lib.ratingStats(); assert.equal(stats.m1.avg,itemAvg,'hid='+hid); assert.equal(stats.m1.count,itemCount);
    const ratings=fresh('../api/ratings.js'); const r=await call(ratings,'/api/ratings?action=summary');
    assert.equal(r.json.data.count,orders,'hid='+hid); assert.equal(r.json.data.avg,avg);
  }
});

test('إحصائيات الإدارة (_sitestats): متوسط + توزيع + نجوم أصناف من غير المخفي، ومخفي: X منفصل، والمنخفض يفضل بعلامة',async()=>{
  for(const hid of [true,false]){
    mock(mkDB(hid)); const D=await fresh('../api/_sitestats').dashboard({from:'2026-10-05',to:'2026-10-11'});
    const dist=Object.fromEntries(D.ratings.map(x=>[x.stars,x.count]));
    assert.equal(dist[1],hid?0:1,'1★ hid='+hid); assert.equal(dist[5],1); assert.equal(dist[3],1);
    assert.equal(D.ratings_hidden.orders,hid?1:0); assert.equal(D.ratings_hidden.items,hid?1:0);
    const item=D.item_stars_top.find(x=>x.item==='برجر'); assert.equal(item.avg,hid?5:3); assert.equal(item.ratings,hid?1:2);
    const low=D.low_rated.find(x=>x.stars===1); assert.ok(low,'الشكوى المنخفضة تفضل في قايمة المتابعة'); assert.equal(low.hidden,hid); assert.equal(!!low.state,hid);
  }
  assert.ok(R('api/_sitestats.js').includes('VR.isHidden'),'_sitestats بيستخدم الفلتر المشترك');
});

test('التحليلات (_analytics): المخفي مش في المتوسط ولا التوزيع، ومعدود لوحده، وفي قايمة المنخفض بعلامة، وإظهاره يرجّعه',async()=>{
  for(const hid of [true,false]){
    mock(mkDB(hid)); const P=await fresh('../api/_analytics').data({from:'2026-10-05',to:'2026-10-11'}), m=A.build(P);
    const rt=A.ratingStats(m,{});
    assert.equal(rt.n,hid?2:3,'hid='+hid); assert.equal(rt.avg,hid?4:3); assert.equal(rt.dist.find(x=>x.key===1).c,hid?0:1); assert.equal(rt.hidden,hid?1:0);
    const low=rt.low.find(x=>x.stars===1); assert.ok(low,'المنخفض المخفي لسه ظاهر'); assert.equal(low.hidden,hid); assert.equal(!!low.state,hid); assert.equal(low.comment,'وحش جدًا');
    assert.deepEqual(m.dims.itemRating[0],hid?[5,1]:[3,2]); assert.equal(m.itemRatingsHidden,hid?1:0);
  }
});

test('لوحة الصحة: المخفي مايتحسبش في «تقييم نجمتين أو أقل» ولا في عدّاد الـ5 تقييمات، وبيظهر كتنبيه «مخفي»',async()=>{
  const base={site_settings:[{id:1,landing:{},config:{},logo:'l'}],branches:[{id:'b1',name:'دسوق',active:true,hours:[{day:0}]}],menu_categories:[{id:'c1',name:'برجر',active:true}],menu_items:[],staff:[],callcenter_managers:[],admins:[{id:'a',name:'m',active:true,code_hash:'x'}],push_subscriptions:[],offers:[]};
  const rate=(n,hidden)=>Array.from({length:n},(_,i)=>({id:'x'+i,order_status:'delivered',created_at:iso('10'),branch_id:'b1',rating:1,rating_hidden:hidden}));
  mock({...base,orders:rate(5,true)}); let r=await fresh('../api/_health').runHealth(); let t=r.data.map(x=>x.title).join(' | ');
  assert.doesNotMatch(t,/نجمتين أو أقل/,'5 تقييمات مخفية = ولا واحد محسوب'); assert.match(t,/تقييمات العملاء 0 من 5/); assert.match(t,/5 تقييم مخفي/);
  mock({...base,orders:rate(5,false)}); r=await fresh('../api/_health').runHealth(); t=r.data.map(x=>x.title).join(' | ');
  assert.match(t,/5 تقييم نجمتين أو أقل/,'نفس التقييمات لما تظهر تتحسب تاني'); assert.doesNotMatch(t,/مخفي/);
});

test('تقارير الكول سنتر: المتوسط والتوزيع من غير المخفي + «مخفي: X» + المنخفض المخفي بعلامة',()=>{
  const cc=R('api/callcenter.js'); assert.match(cc,/_visible_ratings'\)\.visibleRatings\(rows\)/,'تاب التقييمات'); assert.match(cc,/hidden:hiddenN/); assert.match(cc,/hidden:VR\.isHidden\(r\)/);
  const ui=R('public/call-center/js/04-complaints-reports.js'); assert.match(ui,/مخفي: \$\{d\.hidden\} تقييم/); assert.match(ui,/x\.hidden\?/);
  assert.match(R('public/call-center/js/07-staff-more.js'),/مخفي: \$\{d\.hidden\} تقييم/);
  assert.match(R('public/admin/js/08b-analytics.js'),/مخفي: ' \+ rt\.hidden/); assert.match(R('public/admin/js/09-boot.js'),/مخفي: ' \+ \(rh\.orders/);
});

test('مفيش مكان تاني بيفلتر المخفي لوحده (الفلتر في مكان واحد بس)',()=>{
  for(const f of ['api/_lib.js','api/ratings.js','api/_health.js','api/_sitestats.js','api/_analytics.js','api/callcenter.js'])
    assert.doesNotMatch(R(f),/rating_hidden=eq\.false|hidden=eq\.false|filter\(r=>!r\.rating_hidden\)/,f);
});
