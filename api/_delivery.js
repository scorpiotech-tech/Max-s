// Delivery groups: branches that share ONE delivery zone (e.g. "كفر الشيخ" = الخليفه + الجامعه).
// Tables (step1.sql): branches.delivery_group, delivery_groups(name, current_branch_id), order_transfers.
// If the SQL was not run, every function here behaves as "no groups" and the site works exactly as before.
const {sb,branchOpen}=require('./_lib');
const enc=encodeURIComponent;
const PREFIX='group:';
let _c={t:0,v:null};

async function load(fresh){
  if(!fresh&&_c.v&&Date.now()-_c.t<5000)return _c.v;
  let groups=[],brs=[];
  try{[groups,brs]=await Promise.all([sb('delivery_groups?select=name,current_branch_id'),sb('branches?select=id,name,active,delivery_group&delivery_group=not.is.null')]);}catch(e){groups=[];brs=[];}
  const v={};
  for(const g of (groups||[])){
    const ids=(brs||[]).filter(b=>b.delivery_group===g.name);
    if(!ids.length)continue;
    const cur=ids.some(b=>String(b.id)===String(g.current_branch_id))?String(g.current_branch_id):String(ids[0].id);
    v[g.name]={name:g.name,id:PREFIX+g.name,current:cur,branches:ids.map(b=>({id:String(b.id),name:b.name,active:b.active!==false}))};
  }
  _c={t:Date.now(),v};return v;
}
const isGroupId=id=>String(id||'').startsWith(PREFIX);
async function groupById(id){if(!isGroupId(id))return null;const gs=await load();return gs[String(id).slice(PREFIX.length)]||null}
async function groupOfBranch(branchId){const gs=await load();return Object.values(gs).find(g=>g.branches.some(b=>b.id===String(branchId)))||null}
async function sameZone(a,b){if(String(a)===String(b))return true;const g=await groupOfBranch(a);return !!(g&&g.branches.some(x=>x.id===String(b)))}
// every branch id whose delivery areas serve this branch (the branch itself, or all branches of its group)
async function zoneIds(branchId){const g=await groupOfBranch(branchId);return g?g.branches.map(b=>b.id):[String(branchId)]}
async function setCurrent(name,branchId){
  const gs=await load(true);const g=gs[name];
  if(!g||!g.branches.some(b=>b.id===String(branchId)))throw Object.assign(new Error('الفرع ده مش تابع لمجموعة التوصيل'),{status:400});
  await sb('delivery_groups',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({name,current_branch_id:String(branchId)})});
  _c={t:0,v:null};return true;
}

// Pick the real branch for a DELIVERY order placed on a group.
// Preference: the group's current delivery branch first, then the others. A branch qualifies if it can serve the WHOLE cart
// (no item/size/flavour stopped there) and is open (hours + staff on shift, not busy). If the current branch is closed but the other
// one is open and can serve the cart, the order goes to the other one.
async function routeDelivery(g,items,scheduled,preferId){
  const {priceItems,PriceError}=require('./_pricing');
  const SHF=require('./_shifts');
  const first=preferId&&g.branches.some(b=>b.id===String(preferId))?String(preferId):g.current;   // a single area can be routed to its own branch (delivery_areas.route_branch_id)
  const order=[first,...g.branches.map(b=>b.id).filter(id=>id!==first)];
  const rows=await sb(`branches?select=id,name,active,hours,busy&id=in.(${order.map(enc).join(',')})`).catch(()=>[]);
  const byId=new Map((rows||[]).map(r=>[String(r.id),r]));
  const tries=[];
  for(const id of order){
    const br=byId.get(id); if(!br||br.active===false)continue;
    let err=null; try{await priceItems(items,id)}catch(e){if(e instanceof PriceError)err=e;else throw e}
    let open=false;
    if(!err){
      if(scheduled)open=true;
      else{open=br.busy!==true&&branchOpen(br);if(open){const s=await SHF.openShiftsFor(id,{noBreak:true}).catch(()=>[]);open=!!(s&&s[0]);}}
    }
    tries.push({id,err,open});
  }
  if(!tries.length)throw new PriceError(423,'الفرع غير متاح حاليًا');
  const fit=tries.filter(t=>!t.err);
  if(fit.length)return {branchId:(fit.find(t=>t.open)||fit[0]).id};
  const hard=tries.find(t=>t.err.status!==423); if(hard)throw hard.err;
  const list=Array.isArray(items)?items:[];
  if(list.length>1){
    let everyOk=true;
    for(const it of list){
      let ok=false;
      for(const t of tries){ try{await priceItems([it],t.id);ok=true;break}catch(e){if(!(e instanceof PriceError))throw e} }
      if(!ok){everyOk=false;break}
    }
    if(everyOk)throw new PriceError(423,'الصنفين دول مش متاحين مع بعض، شيل واحد منهم');
  }
  throw tries[0].err;
}

const E=(status,msg)=>Object.assign(new Error(msg),{status});
// Public summary for the staff / call-center screens.
async function summary(){
  const gs=await load(true);
  return Object.values(gs).map(g=>({name:g.name,id:g.id,current:g.current,branches:g.branches.filter(b=>b.active).map(b=>({id:b.id,name:b.name}))}));
}
// Move ONE order to another branch of the same group. Only while it is still "new" (before the staff presses تم الاستلام).
async function transferOrder(orderId,toBranchId,byName){
  const o=(await sb(`orders?select=id,order_number,branch_id,order_status&id=eq.${enc(String(orderId||''))}&limit=1`))[0];
  if(!o)throw E(404,'الأوردر غير موجود');
  if(o.order_status!=='new')throw E(409,'الأوردر اتسلّم للموظف خلاص — مينفعش تغيّر الفرع بعد الاستلام');
  const g=await groupOfBranch(o.branch_id);
  const to=g&&g.branches.find(b=>b.id===String(toBranchId));
  if(!to)throw E(400,'الفرع ده مش متاح للتحويل');
  if(String(o.branch_id)===String(toBranchId))throw E(400,'الأوردر أصلاً على الفرع ده');
  if(!to.active)throw E(423,'الفرع المطلوب متوقف حاليًا');
  const r=await sb(`orders?id=eq.${enc(String(o.id))}&order_status=eq.new`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({branch_id:String(toBranchId)})});
  if(!Array.isArray(r)||!r.length)throw E(409,'الأوردر اتسلّم للموظف خلاص — مينفعش تغيّر الفرع بعد الاستلام');
  await sb('order_transfers',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify({order_id:String(o.id),from_branch_id:String(o.branch_id),to_branch_id:String(toBranchId),by_name:String(byName||'').slice(0,80)})}).catch(()=>{});
  return {id:o.id,from:String(o.branch_id),to:String(toBranchId),to_name:to.name};
}

// تحويل مناطق معيّنة لفرع تاني (من غير ما نغيّر فرع التوصيل العام). delivery_areas.route_branch_id = الفرع المخصّص للمنطقة (فاضي = الفرع الحالي للتوصيل).
async function areasOf(){
  const gs=await load(true),out=[];
  for(const g of Object.values(gs)){
    const ids=g.branches.map(b=>b.id);
    let rows=[];try{rows=await sb(`delivery_areas?select=id,name,route_branch_id&branch_id=in.(${ids.map(enc).join(',')})&active=eq.true&order=name.asc&limit=1000`)}catch(e){rows=[]}
    const seen=new Set(),areas=[];
    for(const r of (rows||[])){const k=String(r.name||'').trim();if(seen.has(k))continue;seen.add(k);areas.push({id:String(r.id),name:r.name,route:r.route_branch_id||''})}
    out.push({id:g.id,name:g.name,current:g.current,branches:g.branches.filter(b=>b.active).map(b=>({id:b.id,name:b.name})),areas});
  }
  return out;
}
async function setAreaRoute(areaId,branchId){
  const a=(await sb(`delivery_areas?select=id,name,branch_id&id=eq.${enc(String(areaId||''))}&limit=1`))[0];
  if(!a)throw E(404,'المنطقة غير موجودة');
  const g=await groupOfBranch(a.branch_id);if(!g)throw E(400,'المنطقة دي مش في مجموعة توصيل');
  let val=null;
  if(branchId){if(!g.branches.some(b=>b.id===String(branchId)))throw E(400,'الفرع ده مش في المجموعة');val=String(branchId)}
  const ids=g.branches.map(b=>b.id);
  await sb(`delivery_areas?name=eq.${enc(a.name)}&branch_id=in.(${ids.map(enc).join(',')})`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({route_branch_id:val})});
  return {ok:true};
}
module.exports={areasOf,setAreaRoute,summary,transferOrder,PREFIX,load,isGroupId,groupById,groupOfBranch,sameZone,zoneIds,setCurrent,routeDelivery};
