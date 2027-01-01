// Bulk stop / start for the menu: whole menu, one category, or chosen items.
// what = 'item'   -> the item itself (per branch if branchId, else all branches)
//        'hot' / 'normal' -> only the "حار" / "عادي" option of the item (per branch, or '*' = all branches)
// Used by the call center (api/callcenter.js) and the admin (api/site.js).
const {sb,getMenu}=require('./_lib');
const enc=encodeURIComponent;
const chunk=(a,n)=>{const o=[];for(let i=0;i<a.length;i+=n)o.push(a.slice(i,i+n));return o};
const spiceKind=t=>{t=String(t||'');if(/(^|[\s·])حار($|[\s·])/.test(t))return'hot';if(/(^|[\s·])عادي($|[\s·])/.test(t))return'normal';return''};
const hasSpice=(i,k)=>{const s=i.spice||'none';if(s===k||s==='both')return true;return (i.flavors||[]).some(f=>spiceKind(f.name)===k)};
class StopError extends Error{constructor(status,msg){super(msg);this.status=status}}

async function bulkStop({scope,category_id,item_ids,what,active,branchId}){
  scope=['all','category','items'].includes(scope)?scope:'';
  if(!scope)throw new StopError(400,'النطاق غير صحيح');
  what=['item','hot','normal'].includes(what)?what:'item';
  const on=active!==false;
  const m=await getMenu();
  let items=m.items;
  if(scope==='category'){ if(!category_id)throw new StopError(400,'اختار القسم'); items=items.filter(i=>String(i.category_id)===String(category_id)); }
  if(scope==='items'){ const set=new Set((Array.isArray(item_ids)?item_ids:[]).map(String)); if(!set.size)throw new StopError(400,'اختار صنف واحد على الأقل'); items=items.filter(i=>set.has(String(i.id))); }
  if(!items.length)throw new StopError(400,'مفيش أصناف في النطاق ده');
  const ids=items.map(i=>String(i.id));
  const br=String(branchId||'');
  if(what==='item'){
    if(br){
      for(const part of chunk(ids,100)){
        if(!on) await sb('branch_item_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(part.map(id=>({branch_id:br,item_id:id})))});
        else await sb(`branch_item_stops?branch_id=eq.${enc(br)}&item_id=in.(${part.map(enc).join(',')})`,{method:'DELETE'});
      }
    }else if(scope==='category'){
      await sb(`menu_categories?id=eq.${enc(category_id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:on})});
    }else{
      for(const part of chunk(ids,100)) await sb(`menu_items?id=in.(${part.map(enc).join(',')})`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:on})});
    }
    return {affected:ids.length};
  }
  const key=br||'*';
  if(!on){
    const target=items.filter(i=>hasSpice(i,what));
    if(!target.length)throw new StopError(400,`مفيش أصناف فيها نكهة "${what==='hot'?'حار':'عادي'}" في النطاق ده`);
    for(const part of chunk(target,100)) await sb('branch_spice_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(part.map(i=>({branch_id:key,item_id:String(i.id),spice:what})))});
    return {affected:target.length};
  }
  for(const part of chunk(ids,100)) await sb(`branch_spice_stops?branch_id=eq.${enc(key)}&spice=eq.${what}&item_id=in.(${part.map(enc).join(',')})`,{method:'DELETE'});
  return {affected:ids.length};
}

// Current flavour stops with readable names (for the admin list).
async function listSpiceStops(){
  const [rows,m,brs]=await Promise.all([sb('branch_spice_stops?select=branch_id,item_id,spice&limit=5000').catch(()=>[]),getMenu(),sb('branches?select=id,name').catch(()=>[])]);
  const nm={};m.items.forEach(i=>nm[String(i.id)]=i.name);const bn={};brs.forEach(b=>bn[String(b.id)]=b.name);
  return rows.map(r=>({branch_id:r.branch_id,branch_name:r.branch_id==='*'?'كل الفروع':(bn[String(r.branch_id)]||'فرع'),item_id:r.item_id,item_name:nm[String(r.item_id)]||'—',spice:r.spice}));
}

// Stop / start ONE size of a menu item. branchId = that branch only; empty = all branches (stored as '*').
// Sizes are never switched off globally through item_sizes.active, so the admin can always switch them back on.
async function setSizeStop({size_id,active,branchId}){
  const sid=String(size_id||''); if(!sid)throw new StopError(400,'اختار الحجم');
  const row=(await sb(`item_sizes?select=id,item_id&id=eq.${enc(sid)}&limit=1`).catch(()=>[]))[0];
  if(!row)throw new StopError(404,'الحجم غير موجود');
  const key=String(branchId||'')||'*';
  if(active===false) await sb('branch_size_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{branch_id:key,size_id:sid}])});
  else await sb(`branch_size_stops?branch_id=eq.${enc(key)}&size_id=eq.${enc(sid)}`,{method:'DELETE'});
  return {affected:1,item_id:row.item_id};
}

// Stop / start a whole offer, or one size of an offer (size_id). Rows live in branch_offer_stops (size_id '' = whole offer).
// Whole offer for ALL branches keeps using offers.active (same as before); an offer size for all branches is stored as branch '*'.
async function setOfferStop({offer_id,size_id,active,branchId}){
  const oid=String(offer_id||''); if(!oid)throw new StopError(400,'اختار العرض');
  const o=(await sb(`offers?select=id,sizes&id=eq.${enc(oid)}&limit=1`).catch(()=>[]))[0];
  if(!o)throw new StopError(404,'العرض غير موجود');
  const zid=String(size_id||'');
  if(zid&&!(Array.isArray(o.sizes)?o.sizes:[]).some(z=>z&&String(z.id)===zid))throw new StopError(404,'حجم العرض غير موجود');
  const br=String(branchId||'');
  if(!zid&&!br){ await sb(`offers?id=eq.${enc(oid)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({active:active!==false})}); return {affected:1}; }
  const key=br||'*';
  if(active===false) await sb('branch_offer_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{branch_id:key,offer_id:oid,size_id:zid}])});
  else await sb(`branch_offer_stops?branch_id=eq.${enc(key)}&offer_id=eq.${enc(oid)}&size_id=eq.${enc(zid)}`,{method:'DELETE'});
  return {affected:1};
}

// Stop / start ONE flavour of a menu item (any flavour that is not the عادي/حار switch). branchId empty = all branches ('*').
async function setFlavorStop({flavor_id,active,branchId}){
  const fid=String(flavor_id||''); if(!fid)throw new StopError(400,'اختار النكهة');
  const row=(await sb(`item_flavors?select=id,item_id&id=eq.${enc(fid)}&limit=1`).catch(()=>[]))[0];
  if(!row)throw new StopError(404,'النكهة غير موجودة');
  const key=String(branchId||'')||'*';
  if(active===false) await sb('branch_flavor_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{branch_id:key,flavor_id:fid}])});
  else await sb(`branch_flavor_stops?branch_id=eq.${enc(key)}&flavor_id=eq.${enc(fid)}`,{method:'DELETE'});
  return {affected:1,item_id:row.item_id};
}

// Stop / start ONE flavour of an offer (any flavour, not only عادي/حار). branchId empty = all branches ('*').
async function setOfferFlavorStop({offer_id,flavor_id,active,branchId}){
  const oid=String(offer_id||''),fid=String(flavor_id||''); if(!oid||!fid)throw new StopError(400,'اختار العرض والنكهة');
  const o=(await sb(`offers?select=id,flavors&id=eq.${enc(oid)}&limit=1`).catch(()=>[]))[0];
  if(!o)throw new StopError(404,'العرض غير موجود');
  if(!(Array.isArray(o.flavors)?o.flavors:[]).some(f=>f&&String(f.id)===fid))throw new StopError(404,'نكهة العرض غير موجودة');
  const key=String(branchId||'')||'*';
  if(active===false) await sb('branch_offer_flavor_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{branch_id:key,offer_id:oid,flavor_id:fid}])});
  else await sb(`branch_offer_flavor_stops?branch_id=eq.${enc(key)}&offer_id=eq.${enc(oid)}&flavor_id=eq.${enc(fid)}`,{method:'DELETE'});
  return {affected:1};
}

// Stop / start the "حار" or "عادي" flavour in ALL offers (or only offer_ids) for one branch ('*' = all branches). Same idea as the menu bulk stop.
async function bulkOfferSpice({what,offer_ids,active,branchId}){
  if(!['hot','normal'].includes(what))throw new StopError(400,'اختار حار أو عادي');
  const on=active!==false, key=String(branchId||'')||'*';
  let offers=await sb('offers?select=id,flavors&order=sort_order.asc,id.asc').catch(()=>[]);
  if(Array.isArray(offer_ids)&&offer_ids.length){const set=new Set(offer_ids.map(String));offers=offers.filter(o=>set.has(String(o.id)))}
  const rows=[];
  for(const o of offers)for(const f of (Array.isArray(o.flavors)?o.flavors:[])){if(f&&f.active!==false&&spiceKind(f.name)===what)rows.push({branch_id:key,offer_id:String(o.id),flavor_id:String(f.id)})}
  if(!on){
    if(!rows.length)throw new StopError(400,`مفيش عروض فيها نكهة "${what==='hot'?'حار':'عادي'}"`);
    for(const part of chunk(rows,100)) await sb('branch_offer_flavor_stops',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(part)});
  }else{
    for(const part of chunk(rows,100)) await sb(`branch_offer_flavor_stops?branch_id=eq.${enc(key)}&flavor_id=in.(${part.map(r=>enc(r.flavor_id)).join(',')})`,{method:'DELETE'});
  }
  return {affected:rows.length};
}

// Readable list of current size / offer stops (admin + staff "stopped" lists).
async function listSizeOfferStops(){
  const [sz,of,m,brs,offers,fl,ifl]=await Promise.all([sb('branch_size_stops?select=branch_id,size_id&limit=5000').catch(()=>[]),sb('branch_offer_stops?select=branch_id,offer_id,size_id&limit=5000').catch(()=>[]),getMenu(),sb('branches?select=id,name').catch(()=>[]),sb('offers?select=id,title,sizes,flavors').catch(()=>[]),sb('branch_offer_flavor_stops?select=branch_id,offer_id,flavor_id&limit=5000').catch(()=>[]),sb('branch_flavor_stops?select=branch_id,flavor_id&limit=5000').catch(()=>[])]);
  const bn={};brs.forEach(b=>bn[String(b.id)]=b.name);const bname=id=>id==='*'?'كل الفروع':(bn[String(id)]||'فرع');
  const sizeName={},itemFlName={};m.items.forEach(i=>{(i.sizes||[]).forEach(z=>{sizeName[String(z.id)]={item:i.name,size:z.name}});(i.flavors||[]).forEach(z=>{itemFlName[String(z.id)]={item:i.name,flavor:z.name}})});
  const on={},oz={},ofl={};offers.forEach(o=>{on[String(o.id)]=o.title;(Array.isArray(o.sizes)?o.sizes:[]).forEach(z=>{oz[o.id+'|'+z.id]=z.name});(Array.isArray(o.flavors)?o.flavors:[]).forEach(z=>{ofl[o.id+'|'+z.id]=z.name})});
  return {sizes:sz.map(r=>({branch_id:r.branch_id,branch_name:bname(r.branch_id),size_id:r.size_id,item_name:(sizeName[String(r.size_id)]||{}).item||'—',size_name:(sizeName[String(r.size_id)]||{}).size||'—'})),
          offers:of.map(r=>({branch_id:r.branch_id,branch_name:bname(r.branch_id),offer_id:r.offer_id,offer_name:on[String(r.offer_id)]||'—',size_id:r.size_id||'',size_name:r.size_id?(oz[r.offer_id+'|'+r.size_id]||'—'):''})),
          flavors:(ifl||[]).map(r=>({branch_id:r.branch_id,branch_name:bname(r.branch_id),flavor_id:r.flavor_id,item_name:(itemFlName[String(r.flavor_id)]||{}).item||'—',flavor_name:(itemFlName[String(r.flavor_id)]||{}).flavor||'—'})),
          offer_flavors:fl.map(r=>({branch_id:r.branch_id,branch_name:bname(r.branch_id),offer_id:r.offer_id,offer_name:on[String(r.offer_id)]||'—',flavor_id:r.flavor_id,flavor_name:ofl[r.offer_id+'|'+r.flavor_id]||'—'}))};
}

// "جديد" badge: mode = 'auto' | 'pin' | 'hide' for one item, and/or days = global duration (0 = no automatic badge).
async function setNewBadge({item_id,mode,days}){
  let did=false;
  if(item_id!=null&&item_id!==''&&mode!=null){
    if(!['auto','pin','hide'].includes(mode))throw new StopError(400,'اختيار غير صحيح');
    const id=String(item_id);
    if(mode==='auto') await sb(`menu_new_overrides?item_id=eq.${enc(id)}`,{method:'DELETE'});
    else await sb('menu_new_overrides',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({item_id:id,mode,updated_at:new Date().toISOString()})});
    did=true;
  }
  if(days!=null&&days!==''){
    const d=Math.round(Number(days));
    if(!Number.isFinite(d)||d<0||d>365)throw new StopError(400,'المدة لازم تكون من 0 لـ 365 يوم');
    await sb('menu_new_config',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:1,days:d})});
    did=true;
  }
  if(!did)throw new StopError(400,'مفيش بيانات للحفظ');
  return {ok:true};
}
module.exports={bulkStop,listSpiceStops,setNewBadge,setSizeStop,setOfferStop,setFlavorStop,setOfferFlavorStop,bulkOfferSpice,listSizeOfferStops,StopError,spiceKind,hasSpice};
