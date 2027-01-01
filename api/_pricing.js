// Server-side pricing for a cart. Used by customer orders (orders.js) and call-center scheduled orders (callcenter.js).
// Never trusts prices/names coming from the browser: everything is re-read from the database.
const {sb}=require('./_lib');
const {r2,bestPercent,applyPercent,notesBlocked}=require('./_discounts');

class PriceError extends Error{constructor(status,msg){super(msg);this.status=status;}}

// items: [{kind?:'offer', id, qty, size_id?, flavor_id?, size?, flavor?, name?}]
// Returns {subtotal, lines:[{id,kind,name,price,qty,size,flavor}]}. Throws PriceError(status,msg).
function applyChoice(rc,raw,flavorName,name,required){
  if(!rc||!Array.isArray(rc.options)||rc.options.length<2)return flavorName;
  const ch=String(raw||'').trim();
  if(!ch&&!required)return flavorName;
  const groups=[rc,...(Array.isArray(rc.more)?rc.more:[]).filter(g=>g&&Array.isArray(g.options)&&g.options.length>=2)];
  const picks=ch.split('||').map(s=>s.trim()), out=[];
  groups.forEach((g,k)=>{
    const p=picks[k]||'';
    if(!p){if(required)throw new PriceError(400,`اختار ${g.label||'الاختيار'} لـ "${name}"`);return;}
    if(!g.options.includes(p))throw new PriceError(400,`اختيار غير صحيح لـ "${name}"`);
    out.push(p);
  });
  return [...String(flavorName||'').split(' · ').filter(x=>x&&!out.includes(x)),...out].join(' · ')||null;
}
async function priceItems(items,branchId,opts){
  opts=opts||{};
  items=Array.isArray(items)?items:[];
  if(!items.length)throw new PriceError(400,'السلة فاضية');
  const enc=encodeURIComponent;
  const isOffer=i=>String(i.kind||'')==='offer';
  const offerLines=items.filter(isOffer), menuLines=items.filter(i=>!isOffer(i));
  const ids=[...new Set(menuLines.map(i=>String(i.id||'')).filter(Boolean))];
  // The same item can legitimately appear on several cart lines (e.g. Single and Double), so only require that every line has an id.
  if(menuLines.some(i=>!String(i.id||'')))throw new PriceError(400,'بيانات الأصناف غير صحيحة');
  const menuRows=ids.length?await sb(`menu_items?select=id,name,price,offer,active,category_id,required_choice&id=in.(${ids.map(enc).join(',')})`):[];
  if(menuRows.length!==ids.length)throw new PriceError(400,'يوجد صنف غير موجود في المنيو');
  const catIds=[...new Set(menuRows.map(i=>i.category_id).filter(Boolean))];
  const cats=catIds.length?await sb(`menu_categories?select=id,active&id=in.(${catIds.map(enc).join(',')})`):[];
  const catMap=new Map(cats.map(c=>[String(c.id),c]));
  const menuMap=new Map(menuRows.map(i=>[String(i.id),i]));
  // Category discounts (percent off, optional dates, this branch or '*'). Table missing => none.
  let catDisc=[]; if(catIds.length){ try{ catDisc=await sb(`category_discounts?select=category_id,percent,start_date,end_date,branch_id&active=eq.true&category_id=in.(${catIds.map(enc).join(',')})`)||[]; }catch(e){} }
  const pctFor=row=>row&&row.category_id?bestPercent(catDisc.filter(d=>String(d.category_id)===String(row.category_id)),branchId):0;
  const sizeIds=[...new Set(menuLines.map(i=>String(i.size_id||'')).filter(Boolean))];
  const flavorIds=[...new Set(menuLines.map(i=>String(i.flavor_id||'')).filter(Boolean))];
  // Per-branch stop: the item is off in THIS branch only (other branches keep selling it).
  let stoppedHere=new Set();
  if(branchId&&ids.length){ try{ const r=await sb(`branch_item_stops?select=item_id&branch_id=eq.${enc(branchId)}&item_id=in.(${ids.map(enc).join(',')})`); stoppedHere=new Set((r||[]).map(x=>String(x.item_id))); }catch(e){} }
  // Flavour stops (عادي / حار) for this branch or all branches ('*').
  const kindOf=t=>{t=String(t||'');if(/(^|[\s·])حار($|[\s·])/.test(t))return'hot';if(/(^|[\s·])عادي($|[\s·])/.test(t))return'normal';return''};
  let spiceStopped=new Set();
  if(ids.length){ try{ const r=await sb(`branch_spice_stops?select=item_id,spice&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})&item_id=in.(${ids.map(enc).join(',')})`); spiceStopped=new Set((r||[]).map(x=>String(x.item_id)+'|'+x.spice)); }catch(e){} }
  const sizeRows=sizeIds.length?await sb(`item_sizes?select=id,item_id,name,extra_price,active&id=in.(${sizeIds.map(enc).join(',')})`):[];
  const flavorRows=flavorIds.length?await sb(`item_flavors?select=id,item_id,name,extra_price,active&id=in.(${flavorIds.map(enc).join(',')})`):[];
  // Size stops (this branch or '*' = all branches) + every active size of each item (to know when ALL sizes are off). Table missing => none.
  let sizeStopped=new Set(); const allSizesByItem={};
  if(ids.length){
    // Active sizes are read OUTSIDE the try: they decide whether a size is mandatory, so a failed read must fail the order, not skip the check.
    const allSz=await sb(`item_sizes?select=id,item_id&active=eq.true&item_id=in.(${ids.map(enc).join(',')})`);
    for(const z of (allSz||[]))(allSizesByItem[String(z.item_id)]??=[]).push(String(z.id));
    try{ const stp=await sb(`branch_size_stops?select=size_id&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})`); sizeStopped=new Set((stp||[]).map(x=>String(x.size_id))); }catch(e){}
  }
  // Item-flavour stops (this branch or '*') + every active flavour of each item (to know when ALL flavours are off). Table missing => none.
  let flavorStopped=new Set(); const allFlavByItem={}; const spiceKindsByItem={};   // spiceKindsByItem[itemId] = Set('normal'|'hot') the item offers
  if(ids.length){
    const allFl=await sb(`item_flavors?select=id,item_id,name&active=eq.true&item_id=in.(${ids.map(enc).join(',')})`);
    for(const f of (allFl||[])){
      const iid=String(f.item_id), fid=String(f.id);
      if(fid.startsWith('spice-')){ const k=fid.split('-')[1]; if(k==='normal'||k==='hot')(spiceKindsByItem[iid]??=new Set()).add(k); continue; }
      (allFlavByItem[iid]??=[]).push(f);
      const k=kindOf(f.name); if(k)(spiceKindsByItem[iid]??=new Set()).add(k);
    }
    try{ const fst=await sb(`branch_flavor_stops?select=flavor_id&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})`); flavorStopped=new Set((fst||[]).map(x=>String(x.flavor_id))); }catch(e){}
  }
  const sizeMap=new Map(sizeRows.map(s=>[String(s.id),s]));
  const flavorMap=new Map(flavorRows.map(f=>[String(f.id),f]));
  const todayCairo=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
  // Same rule the menu page uses (Admin > عروض المنيو): active + new price + inside optional start/end dates.
  const liveOfferPrice=row=>{const o=row&&row.offer;if(!o||!o.active||!(Number(o.newPrice)>0))return null;if(o.start&&todayCairo<String(o.start))return null;if(o.end&&todayCairo>String(o.end))return null;return Number(o.newPrice);};
  // Per-size discount prices set in Admin > عروض المنيو (offer.sizePrices[sizeId]); same date window as above.
  const liveOfferSizePrice=(row,sid)=>{const o=row&&row.offer;if(!o||!o.active)return null;if(o.start&&todayCairo<String(o.start))return null;if(o.end&&todayCairo>String(o.end))return null;const v=Number(o.sizePrices&&o.sizePrices[String(sid)]);return v>0?v:null;};
  // Percent offer set in Admin > عروض المنيو (offer.percent): one % for the item, applied to the item price or to EVERY priced size. Same date window.
  const liveOfferPercent=row=>{const o=row&&row.offer;if(!o||!o.active)return 0;const p=Number(o.percent);if(!(p>0&&p<=90))return 0;if(o.start&&todayCairo<String(o.start))return 0;if(o.end&&todayCairo>String(o.end))return 0;return p;};
  let subtotal=0; const lines=[];
  for(const i of menuLines){
    const row=menuMap.get(String(i.id)); const qty=Number(i.qty||1);
    if(row && stoppedHere.has(String(row.id)))throw new PriceError(423,`الصنف "${row.name}" متوقف حاليًا في هذا الفرع`);
    if(!row || row.active===false || (row.category_id && catMap.get(String(row.category_id))?.active===false))throw new PriceError(423,`الصنف "${row?.name||i.name||'غير معروف'}" متوقف حاليًا`);
    {const fl=allFlavByItem[String(row.id)]||[]; if(fl.length&&fl.every(f=>flavorStopped.has(String(f.id))||(kindOf(f.name)&&spiceStopped.has(String(row.id)+'|'+kindOf(f.name)))))throw new PriceError(423,`الصنف "${row.name}" متوقف حاليًا في هذا الفرع (كل نكهاته موقوفة)`);}
    {const mine=allSizesByItem[String(row.id)]||[]; if(mine.length&&mine.every(z=>sizeStopped.has(z)))throw new PriceError(423,`الصنف "${row.name}" متوقف حاليًا في هذا الفرع (كل أحجامه موقوفة)`);}
    if(!Number.isInteger(qty)||qty<1||qty>99)throw new PriceError(400,'كمية أحد الأصناف غير صحيحة');
    const mySizes=allSizesByItem[String(row.id)]||[];
    // A sized item is priced by its size (the menu price is only the "starting from" price): no size => no order.
    if(mySizes.length&&!i.size_id)throw new PriceError(400,`اختار الحجم للصنف \"${row.name}\"`);
    let extra=0, regular=Number(row.price||0), base=liveOfferPrice(row)??regular, sizeName=i.size||null, flavorName=i.flavor||null;
    if(i.size_id){const s=sizeMap.get(String(i.size_id));if(!s||s.active===false||String(s.item_id)!==String(row.id))throw new PriceError(400,`حجم غير صحيح للصنف "${row.name}"`);if(sizeStopped.has(String(s.id)))throw new PriceError(423,`حجم "${s.name}" متوقف حاليًا للصنف "${row.name}"`);if(Number(s.extra_price||0)>0){base=Number(s.extra_price);regular=base;}{const dz=liveOfferSizePrice(row,s.id);if(dz!=null)base=dz;}if(s.name)sizeName=s.name;}
    {const op=liveOfferPercent(row);if(op>0){const c=r2(regular*(1-op/100));if(c>0)base=c;}}   // item % offer replaces any old fixed offer price
    base=applyPercent(base,regular,pctFor(row));   // category discount: only if it beats the price already live (item offer / size offer)
    if(mySizes.length&&!(base>0))throw new PriceError(400,`سعر الصنف \"${row.name}\" غير صحيح`);   // sized item that resolves to 0 (size with no price + base 0) must never go through
    if(i.flavor_id){const f=flavorMap.get(String(i.flavor_id));if(!f||f.active===false||String(f.item_id)!==String(row.id))throw new PriceError(400,`نكهة غير صحيحة للصنف "${row.name}"`);if(flavorStopped.has(String(f.id)))throw new PriceError(423,`نكهة "${f.name}" متوقفة حاليًا للصنف "${row.name}"`);extra+=Number(f.extra_price||0);if(f.name)flavorName=f.name;}
    const sk=kindOf(flavorName)||kindOf(i.flavor);
    {const kinds=spiceKindsByItem[String(row.id)];   // عادي/حار: mandatory for ANY item that offers it (sized or not), and must be one the item really has
      if(kinds&&kinds.size&&!sk)throw new PriceError(400,`اختار عادي أو حار للصنف \"${row.name}\"`);
      if(sk&&kinds&&kinds.size&&!kinds.has(sk))throw new PriceError(400,`نكهة \"${sk==='hot'?'حار':'عادي'}\" غير متاحة للصنف \"${row.name}\"`);}
    if(sk&&spiceStopped.has(String(row.id)+'|'+sk))throw new PriceError(423,`نكهة "${sk==='hot'?'حار':'عادي'}" متوقفة حاليًا للصنف "${row.name}"`);
    const price=base+extra; subtotal+=price*qty;
    flavorName=applyChoice(row.required_choice,i.choice,flavorName,row.name,opts.requireChoice);
    const oldPrice=(regular>0&&base<regular)?r2(regular+extra):null, discountPct=(regular>0&&base<regular)?Math.round((1-base/regular)*1000)/10:0;   // what the customer saw struck-through + the % off
    lines.push({id:row.id,kind:'item',name:String(row.name||i.name||''),price,qty,size:sizeName,flavor:flavorName,old_price:oldPrice,discount_pct:discountPct});
  }
  // Offers (name + ingredients + price set in Admin > العروض): priced from the offers table, never from the browser.
  const offerIds=[...new Set(offerLines.map(i=>String(i.id||'')).filter(Boolean))];
  if(offerLines.some(i=>!String(i.id||'')))throw new PriceError(400,'بيانات العروض غير صحيحة');
  const offerRows=offerIds.length?await sb(`offers?select=*&id=in.(${offerIds.map(enc).join(',')})`):[];
  const offerMap=new Map(offerRows.map(o=>[String(o.id),o]));
  // Offer stops: whole offer (size_id '') or one size of it, for this branch or '*'. Table missing => none.
  const offWhole=new Set(), offSz=new Set(), offFl=new Set();
  if(offerIds.length){ try{ const r=await sb(`branch_offer_stops?select=offer_id,size_id&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})&offer_id=in.(${offerIds.map(enc).join(',')})`); for(const x of (r||[])){ if(x.size_id)offSz.add(String(x.offer_id)+'|'+String(x.size_id)); else offWhole.add(String(x.offer_id)); } }catch(e){} }
  if(offerIds.length){ try{ const r=await sb(`branch_offer_flavor_stops?select=offer_id,flavor_id&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})&offer_id=in.(${offerIds.map(enc).join(',')})`); for(const x of (r||[]))offFl.add(String(x.offer_id)+'|'+String(x.flavor_id)); }catch(e){} }
  const optsOf=(o,k)=>Array.isArray(o&&o[k])?o[k].filter(x=>x&&typeof x==='object'):[];
  for(const i of offerLines){
    const o=offerMap.get(String(i.id)); const qty=Number(i.qty||1);
    const sizes=optsOf(o,'sizes'), flavors=optsOf(o,'flavors');
    // Same rule as menu items: a size with a price replaces the base price; a flavor adds its extra price.
    const sizePriced=sizes.some(z=>z.active!==false&&Number(z.extraPrice||0)>0);
    if(!o || o.active===false || !(Number(o.price||0)>0||sizePriced))throw new PriceError(423,`العرض "${o?.title||i.name||'غير معروف'}" متوقف حاليًا`);
    if(!Number.isInteger(qty)||qty<1||qty>99)throw new PriceError(400,'كمية أحد العروض غير صحيحة');
    if(offWhole.has(String(o.id)))throw new PriceError(423,`العرض "${o.title}" متوقف حاليًا في هذا الفرع`);
    {const lf=flavors.filter(z=>z.active!==false); if(lf.length&&lf.every(z=>offFl.has(String(o.id)+'|'+String(z.id))))throw new PriceError(423,`العرض "${o.title}" متوقف حاليًا في هذا الفرع (كل نكهاته موقوفة)`);}
    {const live=sizes.filter(z=>z.active!==false); if(live.length&&live.every(z=>offSz.has(String(o.id)+'|'+String(z.id))))throw new PriceError(423,`العرض "${o.title}" متوقف حاليًا في هذا الفرع (كل أحجامه موقوفة)`);}
    let base=Number(o.price||0), extra=0, sizeName=null, flavorName=null;
    if(i.size_id){const z=sizes.find(x=>String(x.id)===String(i.size_id));if(!z||z.active===false)throw new PriceError(400,`حجم غير صحيح للعرض "${o.title}"`);if(offSz.has(String(o.id)+'|'+String(z.id)))throw new PriceError(423,`حجم "${z.name}" متوقف حاليًا للعرض "${o.title}"`);if(Number(z.extraPrice||0)>0)base=Number(z.extraPrice);sizeName=z.name||null;}
    if(i.flavor_id){const f=flavors.find(x=>String(x.id)===String(i.flavor_id));if(!f||f.active===false)throw new PriceError(400,`نكهة غير صحيحة للعرض "${o.title}"`);if(offFl.has(String(o.id)+'|'+String(f.id)))throw new PriceError(423,`نكهة "${f.name}" متوقفة حاليًا للعرض "${o.title}"`);extra+=Number(f.extraPrice||0);flavorName=f.name||null;}
    if(!(base>0))throw new PriceError(400,`اختار حجم للعرض "${o.title}"`);
    const price=base+extra; subtotal+=price*qty;
    flavorName=applyChoice(o.required_choice,i.choice,flavorName,o.title,opts.requireChoice);
    lines.push({id:o.id,kind:'offer',name:String(o.title||i.name||'عرض'),price,qty,size:sizeName,flavor:flavorName});
  }
  // Order-notes stops (whole branch / category / item / offer; this branch or '*'). Table missing => none.
  let noteBlocked=false;
  try{ const r=await sb(`order_note_stops?select=kind,target_id,branch_id&branch_id=in.(${[branchId?enc(branchId):null,'*'].filter(Boolean).join(',')})`);
    noteBlocked=notesBlocked(r||[],{branchId,categoryIds:menuRows.map(x=>x.category_id).filter(Boolean),itemIds:ids,offerIds}); }catch(e){}
  return {subtotal,lines,noteBlocked};
}
module.exports={priceItems,PriceError};
