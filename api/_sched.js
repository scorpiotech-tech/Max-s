// Scheduled orders: settings, slot generation (per-branch window), and the automatic status sweep.
// All times are Cairo business time. Nothing here trusts the browser.
const {sb,first,tzParts,notifyOrderStatus}=require('./_lib');

const DEFAULTS={
  enabled:true,
  after_open_min:60,      // first slot = opening + 60
  before_close_min:60,    // last slot  = closing - 60
  step_min:30,            // slot every 30 min
  capacity:8,             // max scheduled orders per slot (per branch)
  min_lead_min:60,        // earliest slot must be at least this far from now
  prep_min:45,            // scheduled order enters preparing this long before delivery time
  out_before_min:15,      // scheduled order goes out with delivery this long before delivery time
  normal_out_after_min:25,// normal order: goes out this long after preparing started
  autoclose_min:30,       // auto "delivered/received" this long after it went out (normal) / after delivery time (scheduled)
  status_prep_delivery_min:30, // حالة الطلبات: التوصيل — من التحضير لخرج للتوصيل
  status_prep_pickup_min:25,   // حالة الطلبات: الحجز — من التحضير للأوردر جاهز الآن
  status_auto_msg_min:90,      // رسالة الحالة بتتبعت للعميل لوحدها بعد المدة دي من دخول الأوردر لو الموظف مبعتهاش
  status_msg_delivery:'خرج طلبك للتوصيل وسيصلك في أقرب وقت ممكن',
  status_msg_pickup:'طلبك جاهز للاستلام من الفرع. بالهنا والشفا',
  auto_normal:true,       // false = normal orders move only when staff / call-center tap the status (scheduled ones stay automatic)
  eta_pickup_min:25,      // "خلال N دقيقة" shown to the customer for PICKUP orders (text only)
  eta_delivery_min:45,    // ... for DELIVERY orders
  same_day_only:true,     // true = customers/call-center can schedule ONLY inside the current operating (shift) day, never tomorrow
  days_ahead:1,           // used only when same_day_only is false: today + tomorrow
  edit_lock_min:60,       // customer can change his scheduled order until this long before the delivery time
  cancel_normal_min:5,    // customer may cancel a NORMAL order only in the first N minutes after ordering (server clock)
  cancel_sched_before_min:60, // customer may cancel a SCHEDULED order until N minutes before its delivery time
  cancel_daily_limit:2,   // after N self-cancels in the same business day the next order is refused ("contact customer service")
  // ---- Deposit (down payment) rules for CASH orders. All amounts are the order TOTAL after discount, delivery included. ----
  deposit_limit:1500,     // cash order with total >= this needs a deposit transfer
  vip_amount:8000,        // "important customer": real (not cancelled) orders worth at least this many EGP ...
  vip_days:30,            // ... in the last N days
  night_start_hour:2,     // night rule: from this Cairo hour (2 = 2 AM) ...
  night_end_hour:4,       // ... until this hour (the closing time, 4 = 4 AM)
  night_min_order:500,    // ... a cash order whose total is above this ...
  night_min_delivery:50   // ... and whose delivery fee is above this needs a deposit
};
const HOUR_KEYS=['night_start_hour','night_end_hour'];
function getSettings(orderSettings){
  const s=Object.assign({},DEFAULTS,(orderSettings&&orderSettings.scheduling)||{});
  for(const k of Object.keys(DEFAULTS)){ if(typeof DEFAULTS[k]==='number'){ const n=Number(s[k]); s[k]=Number.isFinite(n)&&n>=0?n:DEFAULTS[k]; } }
  if(s.step_min<10)s.step_min=30;
  for(const k of ['eta_pickup_min','eta_delivery_min']){ s[k]=Math.round(s[k]); if(!(s[k]>=1&&s[k]<=600))s[k]=DEFAULTS[k]; }
  for(const k of HOUR_KEYS){ if(s[k]>23)s[k]=DEFAULTS[k]; s[k]=Math.floor(s[k]); }
  for(const k of ['status_prep_delivery_min','status_prep_pickup_min','status_auto_msg_min']){ s[k]=Math.round(s[k]); if(!(s[k]>=1&&s[k]<=600))s[k]=DEFAULTS[k]; }
  for(const k of ['status_msg_delivery','status_msg_pickup']){ s[k]=String(s[k]==null?'':s[k]).trim().slice(0,500)||DEFAULTS[k]; }
  s.vip_days=Math.max(1,Math.floor(s.vip_days)||DEFAULTS.vip_days);
  s.enabled=s.enabled!==false;
  s.auto_normal=s.auto_normal!==false&&s.auto_normal!=='false'&&s.auto_normal!==0;
  s.same_day_only=s.same_day_only!==false&&s.same_day_only!=='false'&&s.same_day_only!==0;
  return s;
}

// ---- Deposit settings PER BRANCH ----
// The 7 deposit values are set once for the whole site (scheduling.<key>) and each branch may override any of them
// in scheduling.deposit_by_branch[<branch id>][<key>]. A key the branch leaves empty (or sets to garbage) inherits the site value.
// The important-customer TOTAL is still counted across all branches - only the thresholds are per branch.
const DEPOSIT_KEYS=['deposit_limit','vip_amount','vip_days','night_start_hour','night_end_hour','night_min_order','night_min_delivery'];
function depositSettings(orderSettings,branchId){
  const g=getSettings(orderSettings); const out={}; for(const k of DEPOSIT_KEYS)out[k]=g[k];
  const all=orderSettings&&orderSettings.scheduling&&orderSettings.scheduling.deposit_by_branch;
  const o=(all&&typeof all==='object'&&branchId!=null&&branchId!=='')?all[String(branchId)]:null;
  if(o&&typeof o==='object'){
    for(const k of DEPOSIT_KEYS){
      const raw=o[k]; if(raw===''||raw===null||raw===undefined||typeof raw==='boolean')continue;
      const n=Number(raw); if(!Number.isFinite(n)||n<0)continue;
      if(HOUR_KEYS.includes(k)&&n>23)continue;
      if(k==='vip_days'&&Math.floor(n)<1)continue;
      out[k]=HOUR_KEYS.includes(k)||k==='vip_days'?Math.floor(n):n;
    }
  }
  return out;
}

// Cairo wall-clock (y,m,d,h,mi) -> real Date. h may be >=24 (rolls into next day).
function cairoDate(y,m,d,h,mi){
  const wall=Date.UTC(y,m-1,d,h,mi,0);
  let t=wall;
  for(let i=0;i<2;i++){ const p=tzParts(new Date(t)); const shown=Date.UTC(p.y,p.m-1,p.d,p.h,p.mi,0); t=t-(shown-wall); }
  return new Date(t);
}
const toMin=v=>{const [h,m]=String(v||'').split(':').map(Number);return (h||0)*60+(m||0)};
const pad=n=>String(n).padStart(2,'0');
function addDays(y,m,d,n){const t=new Date(Date.UTC(y,m-1,d+n));return {y:t.getUTCFullYear(),m:t.getUTCMonth()+1,d:t.getUTCDate(),wd:t.getUTCDay()}}

// Opening window of a branch for one calendar day. Closing before opening => closes next day.
// No hours saved => 10:00 -> 04:00 (the chain's normal shift) so scheduling still works.
function shiftFor(branch,day){
  const hours=Array.isArray(branch&&branch.hours)?branch.hours:[];
  let open='10:00',close='04:00';
  if(hours.length){
    const r=hours.find(x=>Number(x.day)===day.wd);
    if(!r||r.enabled===false) return null;
    open=r.open||open; close=r.close||close;
  }
  const o=toMin(open); let c=toMin(close); let dayShift=0;
  if(c<=o){ c+=1440; dayShift=1; }
  return {openMin:o, closeMin:c};
}

// The operating day 'now' belongs to ('YYYY-MM-DD'): the shift that is running right now (end excluded), otherwise today's calendar day.
function operatingDay(branch,now){
  const w=new Date(now).getTime(), t=tzParts(new Date(w));
  for(const k of [0,-1]){
    const day=addDays(t.y,t.m,t.d,k); const sh=shiftFor(branch,day); if(!sh)continue;
    const start=cairoDate(day.y,day.m,day.d,Math.floor(sh.openMin/60),sh.openMin%60).getTime();
    if(w>=start&&w<start+(sh.closeMin-sh.openMin)*60000)return `${day.y}-${pad(day.m)}-${pad(day.d)}`;
  }
  return `${t.y}-${pad(t.m)}-${pad(t.d)}`;
}

// Slots a customer/call-center can pick for a branch. Returns [{time:ISO,label:'HH:MM',date:'YYYY-MM-DD',taken,full}]
async function slotsFor(branch,S,now){
  now=now||new Date();
  const out=[];
  const t=tzParts(now);
  // start from yesterday too: a shift that opened yesterday can still be running past midnight
  // Same-day mode: only the operating day we are in right now (a shift that opened yesterday and runs past midnight is still "today").
  const opDay=S.same_day_only?operatingDay(branch,now):null;
  for(let k=-1;k<=(S.same_day_only?0:S.days_ahead);k++){
    const day=addDays(t.y,t.m,t.d,k);
    if(opDay&&`${day.y}-${pad(day.m)}-${pad(day.d)}`!==opDay)continue;
    const sh=shiftFor(branch,day); if(!sh)continue;
    const first_=sh.openMin+S.after_open_min, last_=sh.closeMin-S.before_close_min;
    for(let m=first_;m<=last_;m+=S.step_min){
      const when=cairoDate(day.y,day.m,day.d,Math.floor(m/60),m%60);
      if(when.getTime()<now.getTime()+S.min_lead_min*60000)continue;
      const lp=tzParts(when);
      out.push({time:when.toISOString(),label:`${pad(lp.h)}:${pad(lp.mi)}`,date:`${day.y}-${pad(day.m)}-${pad(day.d)}`});
    }
  }
  if(!out.length)return out;
  const from=encodeURIComponent(out[0].time), to=encodeURIComponent(out[out.length-1].time);
  const rows=await sb(`orders?select=scheduled_for,order_status&branch_id=eq.${encodeURIComponent(branch.id)}&is_scheduled=eq.true&scheduled_for=gte.${from}&scheduled_for=lte.${to}&limit=2000`).catch(()=>[]);
  const cnt={};
  for(const r of rows){ if(['cancelled','rejected'].includes(r.order_status))continue; const k=new Date(r.scheduled_for).toISOString(); cnt[k]=(cnt[k]||0)+1; }
  for(const s of out){ s.taken=cnt[s.time]||0; s.full=s.taken>=S.capacity; }
  return out;
}

// Validate a requested delivery time against the branch window + capacity. Returns {ok,error,when}.
async function validateSlot(branch,S,isoTime,now){
  if(!S.enabled)return {ok:false,error:'الجدولة متوقفة حاليًا'};
  const d=new Date(isoTime); if(isNaN(d))return {ok:false,error:'وقت التسليم غير صحيح'};
  const slots=await slotsFor(branch,S,now);
  const hit=slots.find(s=>new Date(s.time).getTime()===d.getTime());
  if(!hit)return {ok:false,error:S.same_day_only?'الجدولة متاحة لنفس يوم التشغيل بس — اختار ميعاد من المواعيد المتاحة':'الوقت ده خارج نافذة الجدولة (بعد الفتح بساعة وقبل القفل بساعة)'};
  if(hit.full)return {ok:false,error:'الوقت ده اتملى — اختار وقت تاني'};
  return {ok:true,when:d};
}


// The operating (shift) day a moment belongs to, as 'YYYY-MM-DD' (same value slotsFor puts in slot.date).
// A shift that opened yesterday and runs past midnight still belongs to yesterday. null = outside any shift of that branch.
function shiftDayOf(branch,when){
  const w=new Date(when).getTime(); if(!Number.isFinite(w))return null;
  const t=tzParts(new Date(w));
  for(const k of [0,-1]){
    const day=addDays(t.y,t.m,t.d,k); const sh=shiftFor(branch,day); if(!sh)continue;
    const start=cairoDate(day.y,day.m,day.d,Math.floor(sh.openMin/60),sh.openMin%60).getTime();
    if(w>=start&&w<=start+(sh.closeMin-sh.openMin)*60000)return `${day.y}-${pad(day.m)}-${pad(day.d)}`;
  }
  return null;
}

const RANK={new:0,preparing:1,out_for_delivery:2,delivered:3,done:3};
// Moves orders forward automatically. Runs lazily whenever staff / call-center / tracking load orders,
// so it needs no cron. Never moves an order backward, never touches cancelled/rejected/awaiting-payment ones.
async function sweep(orderSettings,branchId){
  try{
    const S=getSettings(orderSettings); const now=Date.now(); const nowISO=new Date(now).toISOString();
    let q=`orders?select=id,order_status,payment_status,is_scheduled,scheduled_for,preparing_started_at,out_for_delivery_at,order_type&order_status=in.(new,preparing,out_for_delivery)&created_at=gte.${encodeURIComponent(new Date(now-3*864e5).toISOString())}&limit=1000`;
    if(branchId)q+=`&branch_id=eq.${encodeURIComponent(branchId)}`;
    let rows; try{ rows=await sb(q.replace('select=id,','select=status_msg_at,restored_at,created_at,customer_id,id,')); }catch(e){ try{ rows=await sb(q.replace('select=id,','select=restored_at,id,')); }catch(e2){ rows=await sb(q); } } const pushes=[];
    for(const o of rows){
      if(o.payment_status==='pending_review')continue;
      // رسالة الحالة التلقائية: بعد status_auto_msg_min من دخول الأوردر لو الموظف مبعتهاش (الأوردر بعدها بيختفي من حالة الطلبات)
      if(!o.is_scheduled&&o.created_at&&Object.prototype.hasOwnProperty.call(o,'status_msg_at')&&!o.status_msg_at&&['preparing','out_for_delivery'].includes(o.order_status)&&now>=new Date(o.created_at).getTime()+S.status_auto_msg_min*60000){ pushes.push(sendStatusMsg(o,S,'callcenter','تلقائي',false).catch(()=>null)); }
      // أوردرات رسالتها اتبعتت قبل كده وفاضلة «جاري التوصيل»: تتحول «تم التسليم» (إلا اللي رجعوا من الأرشيف)
      if(o.status_msg_at&&!o.restored_at&&!o.is_scheduled&&['preparing','out_for_delivery'].includes(o.order_status)){ pushes.push(markDelivered(o.id)); continue; }
      if(o.restored_at)continue;   // رجع من الأرشيف: الموظف هو اللي بيحرّكه، مفيش تحويل تلقائي ولا إشعار للعميل
      const patch={}; let st=o.order_status;
      if(o.is_scheduled&&o.scheduled_for){
        const T=new Date(o.scheduled_for).getTime();
        if(RANK[st]<3&&now>=T+S.autoclose_min*60000){ patch.order_status='delivered'; patch.delivered_at=nowISO; if(!o.preparing_started_at)patch.preparing_started_at=nowISO; if(!o.out_for_delivery_at)patch.out_for_delivery_at=nowISO; }
        else if(RANK[st]<2&&now>=T-S.out_before_min*60000){ patch.order_status='out_for_delivery'; patch.out_for_delivery_at=nowISO; if(!o.preparing_started_at)patch.preparing_started_at=nowISO; }
        else if(RANK[st]<1&&now>=T-S.prep_min*60000){ patch.order_status='preparing'; patch.preparing_started_at=nowISO; }
      }else if(S.auto_normal){
        if(st==='out_for_delivery'&&o.out_for_delivery_at&&now>=new Date(o.out_for_delivery_at).getTime()+S.autoclose_min*60000){ patch.order_status='delivered'; patch.delivered_at=nowISO; }
        else if(st==='preparing'&&o.preparing_started_at&&now>=new Date(o.preparing_started_at).getTime()+(o.order_type==='pickup'?S.status_prep_pickup_min:S.status_prep_delivery_min)*60000){ patch.order_status='out_for_delivery'; patch.out_for_delivery_at=nowISO; }
      }
      if(patch.order_status){
        const done=await sb(`orders?id=eq.${encodeURIComponent(o.id)}&order_status=eq.${st}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)}).catch(()=>null);
        if(Array.isArray(done)&&done.length) pushes.push(notifyOrderStatus(o.id,patch.order_status));   // the customer hears about automatic moves too
      }
    }
    if(pushes.length) await Promise.race([Promise.allSettled(pushes),new Promise(r=>setTimeout(r,4000))]);
  }catch(e){console.error('sweep',e.message)}
}

// يبعت رسالة الحالة (جملة الإدارة حسب نوع الأوردر) ويعلّم الأوردر. الحجز بيتعلّم قبل الإرسال فمفيش إرسال مرتين.
async function sendStatusMsg(o,S,kind,name,revertOnErr){
  const enc=encodeURIComponent;
  const text=String(o.order_type==='pickup'?S.status_msg_pickup:S.status_msg_delivery).trim();
  const claimed=await sb(`orders?id=eq.${enc(o.id)}&status_msg_at=is.null`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({status_msg_at:new Date().toISOString()})}).catch(()=>null);
  if(!Array.isArray(claimed)||!claimed.length)return {skipped:true};
  const r=await require('./_branchmsg').send({orderId:o.id,text,kind,name});
  // أوردر «ضيف» من غير حساب عميل (مفيش تطبيق نبعتله رسالة أصلاً): مش خطأ حقيقي، يتسلّم عادي من غير رسالة.
  const noCustomer=!!(r&&r.err&&r.err[0]===409&&/مش مربوط بعميل/.test(String(r.err[1]||'')));
  if(r&&r.err&&!noCustomer&&revertOnErr){ await sb(`orders?id=eq.${enc(o.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status_msg_at:null})}).catch(()=>{}); }
  // الرسالة اتبعتت = العميل استلم → الأوردر يبقى «تم التسليم» في كل الصفحات (مش بس يختفي من حالة الطلبات). الإلغاء/عدم الاستلام مش بيتمس.
  if(!(r&&r.err)||noCustomer) await markDelivered(o.id);
  return noCustomer?{row:null}:r;
}
async function markDelivered(id){
  const enc=encodeURIComponent, nowISO=new Date().toISOString();
  try{
    const cur=(await sb(`orders?select=order_status,preparing_started_at,out_for_delivery_at&id=eq.${enc(id)}&limit=1`))[0];
    if(!cur||!['preparing','out_for_delivery'].includes(cur.order_status))return false;
    const patch={order_status:'delivered',delivered_at:nowISO};
    if(!cur.preparing_started_at)patch.preparing_started_at=nowISO;
    if(!cur.out_for_delivery_at)patch.out_for_delivery_at=nowISO;
    const done=await sb(`orders?id=eq.${enc(id)}&order_status=eq.${cur.order_status}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
    return Array.isArray(done)&&done.length>0;
  }catch(e){console.error('markDelivered',e.message);return false}
}
module.exports={sendStatusMsg,markDelivered,DEFAULTS,DEPOSIT_KEYS,depositSettings,getSettings,slotsFor,operatingDay,validateSlot,sweep,cairoDate,shiftDayOf};
