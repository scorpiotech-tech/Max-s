process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');
let ROWS=[], PATCHES=[];
lib.sb=async(q,o)=>{ if(o&&o.method==='PATCH'){PATCHES.push({q,body:JSON.parse(o.body)});return []} return ROWS };
const S=require('../api/_sched');
const min=m=>new Date(Date.now()+m*60000).toISOString();

test('cairoDate: 11:00 Cairo = 08:00 UTC in summer time',()=>{
  assert.equal(S.cairoDate(2026,7,1,11,0).toISOString(),'2026-07-01T08:00:00.000Z');
});
test('slots: shift 10:00-03:00 => first 11:00, last 02:00, never 02:30',async()=>{
  const st=S.getSettings({});
  const br={id:'b',hours:[0,1,2,3,4,5,6].map(d=>({day:d,enabled:true,open:'10:00',close:'03:00'}))};
  const slots=await S.slotsFor(br,st,new Date('2026-09-30T00:00:00Z'));
  const labels=slots.filter(s=>s.date==='2026-09-30').map(s=>s.label);
  assert.equal(labels[0],'11:00'); assert.equal(labels.at(-1),'02:00'); assert.ok(!labels.includes('02:30'));
});
test('slots: full slot is flagged when capacity reached',async()=>{
  const st=S.getSettings({scheduling:{capacity:1}});
  const br={id:'b',hours:[]};
  const now=new Date('2026-09-30T05:00:00Z');   // 08:00 Cairo, before opening: today's slots are all ahead
  const first=(await S.slotsFor(br,st,now))[0];
  ROWS=[{scheduled_for:first.time,order_status:'new'}];
  try{ const again=(await S.slotsFor(br,st,now))[0]; assert.equal(again.full,true); } finally { ROWS=[]; }
});
test('validateSlot rejects a time outside the window',async()=>{
  const br={id:'b',hours:[]};
  const r=await S.validateSlot(br,S.getSettings({}),'2026-09-30T05:00:00Z',new Date('2026-09-30T00:00:00Z'));
  assert.equal(r.ok,false);
});
test('sweep: scheduled + normal orders move forward at the right times',async()=>{
  ROWS=[
   {id:'s1',order_status:'new',is_scheduled:true,scheduled_for:min(40)},
   {id:'s2',order_status:'preparing',is_scheduled:true,scheduled_for:min(10)},
   {id:'s3',order_status:'out_for_delivery',is_scheduled:true,scheduled_for:min(-31)},
   {id:'s4',order_status:'new',is_scheduled:true,scheduled_for:min(120)},
   {id:'n1',order_status:'preparing',preparing_started_at:min(-31)},                       // delivery: 30 min in preparing
   {id:'n4',order_status:'preparing',order_type:'pickup',preparing_started_at:min(-26)},   // pickup: 25 min
   {id:'n5',order_status:'preparing',order_type:'delivery',preparing_started_at:min(-26)}, // delivery, not yet 30 -> stays
   {id:'n2',order_status:'out_for_delivery',out_for_delivery_at:min(-31)},
   {id:'n3',order_status:'new'},
   {id:'p1',order_status:'new',payment_status:'pending_review',is_scheduled:true,scheduled_for:min(-100)}];
  PATCHES=[]; await S.sweep({},null);
  const moved=Object.fromEntries(PATCHES.map(p=>[p.q.split('?id=eq.')[1].split('&')[0],p.body.order_status]));
  assert.deepEqual(moved,{s1:'preparing',s2:'out_for_delivery',s3:'delivered',n1:'out_for_delivery',n4:'out_for_delivery',n2:'delivered'});
});
test('tokens: signed token round-trips and tampering is rejected',()=>{
  const t=lib.issue('customer','c1');
  const req=x=>({headers:{authorization:'Bearer '+x}});
  assert.equal(lib.auth(req(t),'customer').id,'c1');
  assert.equal(lib.auth(req(t),'staff'),null);
  assert.equal(lib.auth(req(t.slice(0,-3)+'xxx'),'customer'),null);
});

test('inspector: flags zero-price item, empty branch setup, and stuck order',async()=>{
  const tables={
    'site_settings':[{id:1,landing:{},config:{},logo:''}],
    'branches':[{id:'b1',name:'الخليفة',active:true,hours:[]}],
    'menu_categories':[{id:'c1',name:'تشكن',active:true}],
    'menu_items':[{id:'i1',category_id:'c1',name:'تشكن لافا',price:0,prices:{},active:true,image:''}],
    'item_sizes':[],'item_flavors':[],'delivery_areas':[],'payment_methods':[],'staff':[],'callcenter_managers':[],
    'admins':[{id:'a',name:'m',active:true,code_hash:'x'}],'offers':[],'push_subscriptions':[],
    'orders':[{id:'o1',order_number:'Order 5',order_status:'new',created_at:new Date(Date.now()-50*60000).toISOString(),branch_id:'b1'}]
  };
  lib.sb=async q=>{const t=q.split('?')[0]; return tables[t]||[]};
  delete require.cache[require.resolve('../api/_health')];
  const H=require('../api/_health');
  const r=await H.runHealth();
  const titles=r.data.map(x=>x.title).join(' | ');
  assert.match(titles,/تشكن لافا.*سعره صفر/);
  assert.match(titles,/من غير مواعيد شغل/);
  assert.match(titles,/محدش استلمه/);
  assert.ok(r.counts.error>=1);
});

test('inspector extras: price outlier, old complaint, silent branch, no push device',async()=>{
  const old=new Date(Date.now()-50*3600e3).toISOString();
  const mk=(id,price)=>({id,category_id:'c1',name:'صنف'+id,price,prices:{},active:true,image:'x',description:'d'});
  const tables={
    'site_settings':[{id:1,landing:{social:[{type:'facebook',value:''}]},config:{},logo:'l'}],
    'branches':[{id:'b1',name:'دسوق',active:true,hours:[{day:0}]}],
    'menu_categories':[{id:'c1',name:'برجر',active:true}],
    'menu_items':[mk('1',100),mk('2',105),mk('3',110),mk('4',95),mk('5',5)],
    'complaints':[{id:'k1',customer_name:'أحمد',branch_id:'b1',status:'new',created_at:old}],
    'orders':[], 'staff':[{id:'s1',name:'علي',branch_id:'b1',active:true,code_hash:'x'}],
    'push_subscriptions':[], 'admins':[{id:'a',name:'m',active:true,code_hash:'x'}]
  };
  lib.sb=async q=>tables[q.split('?')[0]]||[];
  process.env.VAPID_PUBLIC_KEY='k';
  delete require.cache[require.resolve('../api/_health')];
  const r=await require('../api/_health').runHealth();
  const t=r.data.map(x=>x.title).join(' | ');
  assert.match(t,/صنف5.*أقل بكتير/);
  assert.match(t,/شكوى من "أحمد"/);
  assert.match(t,/مفيهوش أي أوردر في آخر 24 ساعة/);
  assert.match(t,/موظف "علي".*مش مشترك/);
  assert.match(t,/صف سوشيال \(facebook\) فاضي/);
  delete process.env.VAPID_PUBLIC_KEY;
});

test('inspector network: broken + oversized images and dead link are flagged',async()=>{
  const tables={
    'site_settings':[{id:1,logo:'',landing:{social:[{type:'link',value:'https://dead.example/x'}]},google_review:{}}],
    'branches':[], 'offers':[],
    'menu_items':[{name:'ok',image:'https://img.example/ok.jpg',active:true},{name:'broken',image:'https://img.example/gone.jpg',active:true},{name:'huge',image:'https://img.example/big.jpg',active:true}]
  };
  lib.sb=async q=>tables[q.split('?')[0]]||[];
  const realFetch=global.fetch;
  global.fetch=async(url)=>{
    if(url.includes('ok.jpg'))return {status:200,headers:{get:()=>'50000'}};
    if(url.includes('big.jpg'))return {status:200,headers:{get:()=>String(3*1024*1024)}};
    if(url.includes('dead.example'))throw new Error('ENOTFOUND');
    return {status:404,headers:{get:()=>'0'}};
  };
  delete require.cache[require.resolve('../api/_health')];
  const r=await require('../api/_health').runHealthNet();
  global.fetch=realFetch;
  const t=r.data.map(x=>x.title).join(' | ');
  assert.match(t,/broken.*مش بتفتح/);
  assert.match(t,/huge.*كبيرة/);
  assert.match(t,/لينك سوشيال.*مش بيفتح/);
  assert.ok(!/"ok"/.test(t));
});

test('sweep: auto_normal=false leaves normal orders alone but scheduled ones stay automatic',async()=>{
  ROWS=[
   {id:'s1',order_status:'new',is_scheduled:true,scheduled_for:min(40)},
   {id:'n1',order_status:'preparing',preparing_started_at:min(-26)},
   {id:'n2',order_status:'out_for_delivery',out_for_delivery_at:min(-31)}];
  PATCHES=[]; await S.sweep({scheduling:{auto_normal:false}},null);
  const moved=Object.fromEntries(PATCHES.map(p=>[p.q.split('?id=eq.')[1].split('&')[0],p.body.order_status]));
  assert.deepEqual(moved,{s1:'preparing'});
});

// ---------- same operating day only ----------
const BR_1003={id:'b',hours:[0,1,2,3,4,5,6].map(d=>({day:d,enabled:true,open:'10:00',close:'03:00'}))};
test('same_day_only is ON by default and the admin can turn it off',()=>{
  assert.equal(S.getSettings({}).same_day_only,true);
  assert.equal(S.getSettings({scheduling:{same_day_only:false}}).same_day_only,false);
  assert.equal(S.getSettings({scheduling:{same_day_only:'false'}}).same_day_only,false);
});
test('same-day: slots only inside today\'s operating day, none for tomorrow',async()=>{
  ROWS=[];
  const slots=await S.slotsFor(BR_1003,S.getSettings({}),new Date('2026-09-30T00:00:00Z'));   // 03:00 Cairo, Sept 30
  assert.ok(slots.length>0);
  assert.ok(slots.every(s=>s.date==='2026-09-30'),'all slots belong to Sept 30');
  assert.equal(slots[0].label,'11:00');
});
test('same-day: after midnight the running shift still counts as "today" (yesterday\'s shift day)',async()=>{
  ROWS=[];
  const now=new Date('2026-09-30T22:00:00Z');   // 01:00 Cairo on Oct 1, inside the shift that opened Sept 30
  assert.equal(S.operatingDay(BR_1003,now),'2026-09-30');
  const slots=await S.slotsFor(BR_1003,S.getSettings({}),now);
  assert.ok(slots.every(s=>s.date==='2026-09-30'));
  assert.deepEqual(slots.map(s=>s.label),['02:00']);
});
test('same-day OFF: tomorrow slots come back (days_ahead)',async()=>{
  ROWS=[];
  const slots=await S.slotsFor(BR_1003,S.getSettings({scheduling:{same_day_only:false}}),new Date('2026-09-30T00:00:00Z'));
  assert.ok(slots.some(s=>s.date==='2026-10-01'));
});
test('same-day: validateSlot refuses a tomorrow time with a clear message, accepts it when the switch is off',async()=>{
  ROWS=[];
  const now=new Date('2026-09-30T00:00:00Z'), tomorrow11='2026-10-01T08:00:00Z';   // 11:00 Cairo on Oct 1
  const a=await S.validateSlot(BR_1003,S.getSettings({}),tomorrow11,now);
  assert.equal(a.ok,false); assert.match(a.error,/نفس يوم التشغيل/);
  const b=await S.validateSlot(BR_1003,S.getSettings({scheduling:{same_day_only:false}}),tomorrow11,now);
  assert.equal(b.ok,true);
  const c=await S.validateSlot(BR_1003,S.getSettings({}),'2026-09-30T08:00:00Z',now);   // 11:00 today
  assert.equal(c.ok,true);
});
