// Category discounts + "order notes" stops. Pure helpers (no DB calls) so the same rules are unit-tested.
// The browser (public/menu/index.html) mirrors the same rules for display; the server is the one that decides the real price.
const r2=x=>Math.round(Number(x||0)*100)/100;
const cairoToday=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});

// rows: [{percent,start|start_date,end|end_date,branch|branch_id,active?}] -> best (highest) percent live today for this branch, or 0.
function bestPercent(rows,branchId,today=cairoToday()){
  let best=0;
  for(const d of (Array.isArray(rows)?rows:[])){
    if(!d||d.active===false)continue;
    const p=Number(d.percent||0); if(!(p>0&&p<=90))continue;
    const st=String(d.start??d.start_date??''), en=String(d.end??d.end_date??'');
    if(st&&today<st)continue; if(en&&today>en)continue;
    const br=String(d.branch??d.branch_id??'*');
    if(br!=='*'&&!(branchId&&br===String(branchId)))continue;
    if(p>best)best=p;
  }
  return best;
}
// The discounted price can only lower the price that is already live (item offers never stack with it: the best one wins).
function applyPercent(current,regular,pct){
  if(!(pct>0))return current;
  const cand=r2(Number(regular||0)*(1-pct/100));
  return cand>0&&cand<current?cand:current;
}
// stops: [{kind,target|target_id,branch|branch_id}] ; ctx: {branchId, categoryIds:[], itemIds:[], offerIds:[]}
function notesBlocked(stops,ctx){
  const cat=new Set((ctx.categoryIds||[]).map(String)),itm=new Set((ctx.itemIds||[]).map(String)),off=new Set((ctx.offerIds||[]).map(String));
  for(const s of (Array.isArray(stops)?stops:[])){
    const br=String(s.branch??s.branch_id??'*'); if(br!=='*'&&!(ctx.branchId&&br===String(ctx.branchId)))continue;
    const t=String(s.target??s.target_id??'');
    if(s.kind==='branch')return true;
    if(s.kind==='category'&&cat.has(t))return true;
    if(s.kind==='item'&&itm.has(t))return true;
    if(s.kind==='offer'&&off.has(t))return true;
  }
  return false;
}
// What is on offer RIGHT NOW in one branch (for the staff page "العروض المتاحة حاليًا").
// menu = getMenu() result; offers = rows of the offers table; offerStops = branch_offer_stops rows. Pure: no DB calls.
function liveDiscounts({menu,offers,offerStops},branchId,today=cairoToday()){
  const br=String(branchId||''), m=menu||{categories:[],items:[]};
  const inWin=(st,en)=>!(st&&today<String(st))&&!(en&&today>String(en));
  const here=i=>i.active!==false&&!(i.stoppedIn||[]).map(String).some(x=>x===br||x==='*');
  const catName={}; (m.categories||[]).forEach(c=>{catName[String(c.id)]=c.name});
  const catOk=new Set((m.categories||[]).filter(c=>c.active!==false).map(c=>String(c.id)));
  const items=(m.items||[]).filter(i=>here(i)&&(!i.category_id||catOk.has(String(i.category_id))));
  // categories with a live % discount in this branch
  const cats={};
  for(const it of items){
    const pct=bestPercent(it.catDiscounts,br,today); if(!(pct>0))continue;
    const row=(cats[String(it.category_id)]=cats[String(it.category_id)]||{id:it.category_id,name:catName[String(it.category_id)]||'',percent:0,items:0,start:'',end:''});
    row.items++; if(pct>row.percent){row.percent=pct; const d=(it.catDiscounts||[]).filter(x=>Number(x.percent)===pct)[0]||{}; row.start=d.start||''; row.end=d.end||'';}
  }
  // items with their own offer (percent, or the older fixed price / per-size prices)
  const itemRows=[];
  for(const it of items){
    const o=it.offer||{}; if(!o.active||!inWin(o.start,o.end))continue;
    const pct=Number(o.percent), priced=(it.sizes||[]).filter(z=>z.active!==false&&!(z.stoppedIn||[]).map(String).some(x=>x===br||x==='*')&&Number(z.extraPrice||0)>0);
    let sizes=[],price=null;
    if(pct>0&&pct<=90){ if(priced.length)sizes=priced.map(z=>({name:z.name,old:Number(z.extraPrice),now:r2(Number(z.extraPrice)*(1-pct/100))})); else price={old:Number(it.price||0),now:r2(Number(it.price||0)*(1-pct/100))}; }
    else{ const sp=o.sizePrices||{}; sizes=priced.filter(z=>Number(sp[z.id])>0).map(z=>({name:z.name,old:Number(z.extraPrice),now:Number(sp[z.id])})); if(!priced.length&&Number(o.newPrice)>0)price={old:Number(it.price||0),now:Number(o.newPrice)}; if(!sizes.length&&!price)continue; }
    itemRows.push({id:it.id,name:it.name,category:catName[String(it.category_id)]||'',percent:pct>0&&pct<=90?pct:0,start:o.start||'',end:o.end||'',sizes,price});
  }
  // bundle offers (Admin > العروض) that are on and not stopped for this branch
  const whole=new Set((Array.isArray(offerStops)?offerStops:[]).filter(x=>!x.size_id&&(String(x.branch_id)===br||x.branch_id==='*')).map(x=>String(x.offer_id)));
  const offerRows=(Array.isArray(offers)?offers:[]).filter(o=>o&&o.active!==false&&!whole.has(String(o.id))).map(o=>{
    const stopSz=new Set((Array.isArray(offerStops)?offerStops:[]).filter(x=>x.size_id&&String(x.offer_id)===String(o.id)&&(String(x.branch_id)===br||x.branch_id==='*')).map(x=>String(x.size_id)));
    const sizes=(Array.isArray(o.sizes)?o.sizes:[]).filter(z=>z&&z.active!==false&&!stopSz.has(String(z.id))&&Number(z.extraPrice||0)>0).map(z=>({name:z.name,price:Number(z.extraPrice)}));
    return {id:o.id,title:o.title||'',description:o.description||'',price:Number(o.price||0),sizes};
  });
  return {categories:Object.values(cats).sort((a,b)=>b.percent-a.percent),items:itemRows,offers:offerRows,date:today};
}
module.exports={r2,cairoToday,bestPercent,applyPercent,notesBlocked,liveDiscounts};

