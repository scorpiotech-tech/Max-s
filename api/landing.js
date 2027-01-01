const {json,fail,getState,branchOpen,sb}=require('./_lib');
const IMG=require('./_img');
const DLV=require('./_delivery');
module.exports=async function(req,res){try{if(req.method!=='GET')return fail(res,405,'Method not allowed');
  const _seo=new URL(req.url,'http://local').searchParams.get('seo');
  if(_seo==='robots'||_seo==='sitemap'){   // robots.txt / sitemap.xml: absolute URLs come from the host the visitor used, so nothing is hard-coded
    const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim().toLowerCase();
    const base=/^[a-z0-9.-]+(:\d{1,5})?$/.test(host)?'https://'+host:'';
    res.statusCode=200; res.setHeader('Cache-Control','public, s-maxage=3600, stale-while-revalidate=86400');
    if(_seo==='robots'){res.setHeader('Content-Type','text/plain; charset=utf-8');return res.end('User-agent: *\nDisallow: /admin\nDisallow: /staff\nDisallow: /call-center\nDisallow: /internal\nDisallow: /track\nDisallow: /api/\nAllow: /\n'+(base?'\nSitemap: '+base+'/sitemap.xml\n':''))}
    res.setHeader('Content-Type','application/xml; charset=utf-8');
    return res.end('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+['/','/menu/','/complaints/'].map(p=>'  <url><loc>'+base+p+'</loc></url>').join('\n')+'\n</urlset>\n')}
  const imgPath=new URL(req.url,'http://local').searchParams.get('img');
  if(imgPath){let d=await IMG.fastPick(imgPath);if(!d){const s0=await getState({light:true});d=IMG.pickByPath(buildPayload(s0),imgPath)}if(!d){res.statusCode=404;res.setHeader('Cache-Control','public, max-age=60');return res.end('not found')}return IMG.sendDataUrl(res,d)}
  // getState, (sweep -> open shifts) and the day-closed check do not depend on each other: run them together
  const _T=require('./_lib').stopwatch('api_landing');
  const _shiftsP=require('./_shifts').sweepShifts().catch(()=>{}).then(()=>sb('shifts?select=branch_id&status=eq.open&break_started_at=is.null&limit=1000').catch(()=>null));
  const [s,sh,_dayClosed,groups,_pp]=await Promise.all([getState({light:true}),_shiftsP,require('./_dayclose').isDayClosed().catch(()=>false),DLV.load().catch(()=>({})),sb('branches?select=id&pickup_paused=eq.true').catch(()=>null)]);
  /* branch is OPEN only if: active + inside its hours + at least one staff member has an open shift (not on break) */
  let staffed=Array.isArray(sh)?new Set(sh.map(r=>String(r.branch_id))):null;
  if(staffed){const AB=await require('./_lib').allBranchId().catch(()=>null);if(AB&&staffed.has(String(AB)))staffed.add('null');}   // legacy fake branch "كل الفروع" = covers all
  if(_dayClosed)staffed=new Set();   // اليوم مقفول: كل الفروع مقفولة   // null = could not read shifts -> do not close because of it
  const payload=buildPayload(s,staffed,groups);try{const _pi=new Set((Array.isArray(_pp)?_pp:[]).map(r=>String(r.id)));((payload&&payload.branches)||[]).forEach(b=>{b.pickup_paused=_pi.has(String(b.id));(b.members||[]).forEach(m=>{m.pickup_paused=_pi.has(String(m.id))})})}catch(e){} _T.mark('db');
  const _out=IMG.slimImages(payload); _T.finish(res);
  return json(res,200,_out,'public, s-maxage=3, stale-while-revalidate=5')}catch(e){return fail(res,e.status||500,e.message||'Server error')}};

/* Delivery groups ("كفر الشيخ" = الخليفه + الجامعه): the customer sees ONE virtual branch for delivery (id "group:<name>", members = the real branches,
   used only for reservations). The group is closed only if ALL its branches are closed. An item/size/flavour/offer stopped in EVERY branch of the group
   also gets the group id in its stoppedIn, so the menu shows it stopped only when no branch of the group can serve it. */
function groupBranches(list,groups){
  const gs=Object.values(groups||{}); if(!gs.length)return list;
  const out=[],done=new Set();
  for(const b of list){
    const g=gs.find(g=>g.branches.some(m=>m.id===String(b.id)));
    if(!g){out.push(b);continue}
    if(done.has(g.id))continue; done.add(g.id);
    const mem=list.filter(x=>g.branches.some(m=>m.id===String(x.id)));
    const cur=mem.find(x=>String(x.id)===g.current)||mem[0];
    const anyOpen=mem.some(x=>x.open!==false);
    out.push({...cur,id:g.id,name:g.name,members:mem.map(x=>({id:String(x.id),name:x.name,open:x.open!==false,active:x.active!==false,closed_reason:x.closed_reason||''})),open:anyOpen,active:mem.some(x=>x.active!==false),closed_reason:anyOpen?'':(cur.closed_reason||'')});
  }
  return out;
}
function groupAreas(areas,groups){
  const gs=Object.values(groups||{}); if(!gs.length)return areas;
  const seen=new Set(),out=[];
  for(const a of areas){
    const g=gs.find(g=>g.branches.some(m=>m.id===String(a.branch_id)));
    if(!g){out.push(a);continue}
    const k=g.id+'|'+String(a.name||'').trim(); if(seen.has(k))continue; seen.add(k);
    out.push({...a,branch_id:g.id});
  }
  return out;
}
function groupStopper(groups){
  const gs=Object.values(groups||{});
  const fix=arr=>{ if(!Array.isArray(arr))return arr; const a=arr.map(String); const extra=gs.filter(g=>!a.includes(g.id)&&g.branches.every(m=>a.includes(m.id)||a.includes('*'))).map(g=>g.id); return extra.length?arr.concat(extra):arr; };
  const cp=n=>{ if(!n||typeof n!=='object')return n; const o={...n};
    if(Array.isArray(n.stoppedIn))o.stoppedIn=fix(n.stoppedIn);
    if(n.spiceStops&&typeof n.spiceStops==='object'){o.spiceStops={};for(const k of Object.keys(n.spiceStops))o.spiceStops[k]=fix(n.spiceStops[k])}
    if(Array.isArray(n.sizes))o.sizes=n.sizes.map(cp);
    if(Array.isArray(n.flavors))o.flavors=n.flavors.map(cp);
    return o; };
  return cp;
}
function pubLanding(l){const o=Object.assign({},l||{});if(o.order_settings){const os=Object.assign({},o.order_settings);if(os.scheduling){os.scheduling=Object.assign({},os.scheduling);["vip_days","vip_amount","deposit_limit","deposit_by_branch","night_min_order","night_min_delivery","cancel_daily_limit"].forEach(function(k){delete os.scheduling[k]})}o.order_settings=os}return o}
function buildPayload(s,staffed,groups){const activeMenu={categories:s.menu.categories.filter(x=>x.active!==false),items:s.menu.items.filter(x=>x.active!==false),noteStops:s.menu.noteStops||[]};activeMenu.categories=activeMenu.categories.filter(c=>activeMenu.items.some(i=>i.category_id===c.id));const data={...pubLanding(s.landing),logo:s.logo,internal:s.internal||{},menu:activeMenu,payment_methods:s.payment_methods.filter(x=>x.active!==false),delivery_areas:s.delivery_areas.filter(x=>x.active!==false),branches:s.branches.filter(x=>x.show_customer!==false).map(x=>{const hoursOpen=branchOpen(x);const noStaff=hoursOpen&&staffed&&!staffed.has(String(x.id))&&!staffed.has('null');const busy=x.busy===true;return {...x,open:hoursOpen&&!noStaff&&!busy,closed_reason:x.active===false?'stopped':(!hoursOpen?'hours':(noStaff?'no_staff':(busy?'busy':'')))}}),loyalty:s.loyalty||{},google_review:s.google_review||{},offers:(s.offers||[]).filter(x=>x.active!==false).map(x=>({id:x.id,url:x.url||x.image||'',title:x.title,description:x.description,price:x.price,badge:x.badge,active:x.active!==false,sort:x.sort,stoppedIn:x.stoppedIn||[],sizes:(x.sizes||[]).filter(z=>z.active!==false),flavors:(x.flavors||[]).filter(z=>z.active!==false)}))};
  if(groups&&Object.keys(groups).length){
    data.branches=groupBranches(data.branches,groups);
    data.delivery_areas=groupAreas(data.delivery_areas,groups);
    const _cp=groupStopper(groups); data.menu={...data.menu,items:data.menu.items.map(_cp)}; data.offers=data.offers.map(_cp);
  }
  return data}