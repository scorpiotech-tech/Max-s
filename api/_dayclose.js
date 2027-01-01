// يوم العمل (Business day): "إنهاء اليوم" / "بداية يوم عمل" — منفصل تمامًا عن إنهاء الشيفت.
// بيعمله الموظف المربوط بكل الفروع (الكول سنتر). بعد إنهاء اليوم كل الأوردرات المنتهية (اتسلّمت / اتلغت) بتتقفل:
//   مينفعش تتعدّل ولا تتلغي ولا تترجع للتوزيع (السيرفر بيرفض، مش الشاشة بس).
// الأوردرات اللي لسه شغالة (جديد / تحضير / توصيل) بتمنع إنهاء اليوم لحد ما تتقفل. المجدولة اللي لسه ميعادها جاي مش بتمنع.
// الجداول: supabase/2026-10-20_requests_and_business_day.sql — لو لسه ما اتشغلش: القفل بيتخطّى (مفيش حاجة بتتكسر) وزراير اليوم بترجّع رسالة واضحة.
const {sb}=require('./_lib');
const enc=encodeURIComponent;

const NO_TABLE='جدول يوم العمل مش موجود — شغّل ملف supabase/2026-10-20_requests_and_business_day.sql في Supabase الأول';
const LOCKED_MSG='اليوم اتقفل — الأوردر ده مقفول ومينفعش يتعدّل أو يترجع للتوزيع';
const TERMINAL=['delivered','done','cancelled'];

function missing(e){return !!e&&(e.status===404||/business_days|locked_at|business_day_id|PGRST20|42P01|42703/.test(String(e.message||'')+JSON.stringify(e.data||'')))}

// الأوردر ده مقفول؟ (قبل ما الـ SQL يتشغل = مش مقفول أبدًا)
async function isLocked(orderId){
  if(!orderId)return false;
  try{const r=await sb(`orders?select=locked_at&id=eq.${enc(orderId)}&limit=1`);return !!(Array.isArray(r)&&r[0]&&r[0].locked_at)}
  catch(e){return false}
}
// بيرجّع [status,message] لو مقفول، وإلا null — تتحط في أول أي إجراء بيعدّل أوردر.
async function lockErr(orderId){return (await isLocked(orderId))?[423,LOCKED_MSG]:null}

async function current(){
  try{
    const r=await sb('business_days?select=*&order=started_at.desc&limit=1');
    const day=Array.isArray(r)&&r[0]?r[0]:null;
    return {ready:true,day,open:!!(day&&day.status==='open')};
  }catch(e){
    if(missing(e))return {ready:false,day:null,open:false};
    throw e;
  }
}

// أوردرات لسه شغّالة (بتمنع إنهاء اليوم). المجدولة اللي لسه "جديد" وميعادها جاي مش بتتحسب.
async function liveOrders(){
  const rows=await sb('orders?select=id,order_number,order_status,is_scheduled,scheduled_for,branch_id&order_status=in.(new,preparing,out_for_delivery,awaiting_deposit,awaiting_approval)&limit=500').catch(()=>[]);
  const now=Date.now();
  return (Array.isArray(rows)?rows:[]).filter(o=>!(o.order_status==='new'&&o.is_scheduled&&o.scheduled_for&&new Date(o.scheduled_for).getTime()>now));
}

async function status(){
  const c=await current();
  if(!c.ready)return {ready:false,open:false,day:null,live:0};
  const live=c.open?(await liveOrders()).length:0;
  return {ready:true,open:c.open,day:c.day,live};
}

async function startDay(by){
  const c=await current();
  if(!c.ready)return {err:[500,NO_TABLE]};
  if(c.open)return {err:[409,'في يوم عمل شغّال بالفعل — اقفله الأول بـ "إنهاء اليوم"']};
  const r=await sb('business_days',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({started_by:String(by||'').slice(0,80)||null})});
  return {ok:true,day:Array.isArray(r)?r[0]:r};
}

// بيقفل كل شيفت مفتوح (بما فيه اللي في استراحة) ويحسب الاستراحة المفتوحة زي إنهاء الشيفت العادي.
async function closeOpenShifts(nowIso){
  const rows=await sb('shifts?select=id,break_seconds,break_started_at,breaks&status=eq.open&limit=500').catch(()=>[]);
  let n=0; const nowMs=new Date(nowIso).getTime();
  for(const s of (Array.isArray(rows)?rows:[])){
    let bs=Number(s.break_seconds||0); const arr=Array.isArray(s.breaks)?s.breaks.slice():[];
    if(s.break_started_at){const st=new Date(s.break_started_at).getTime(),d=Math.max(0,Math.floor((nowMs-st)/1000));bs+=d;arr.push({started_at:s.break_started_at,ended_at:nowIso,duration_seconds:d})}
    await sb(`shifts?id=eq.${enc(s.id)}&status=eq.open`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({ended_at:nowIso,status:'closed',break_seconds:Math.floor(bs),break_started_at:null,breaks:arr})}).then(()=>{n++}).catch(()=>{});
  }
  return n;
}

async function endDay(by){
  const c=await current();
  if(!c.ready)return {err:[500,NO_TABLE]};
  let day=c.open?c.day:null;
  const cairo=d=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,mins:Number(p.hour)*60+Number(p.minute)}};
  if(day&&day.started_at){const a=cairo(new Date(day.started_at)),b=cairo(new Date());if(a.date===b.date){const left=1440-b.mins;return {err:[409,`مينفعش تنهي يوم العمل قبل الساعة 12 بليل — فاضل ${Math.floor(left/60)} ساعة و${left%60} دقيقة`]}}}
  const live=await liveOrders();
  if(live.length){
    const nums=live.slice(0,8).map(o=>'#'+(String(o.order_number||'').match(/(\d+)$/)||['',''])[1]).join(' ');
    return {err:[409,`في ${live.length} أوردر لسه شغّال (${nums}${live.length>8?' …':''}) — اقفلهم (تسليم / عدم استلام / إلغاء / قبول أو رفض الإيداع) الأول وبعدين أنهي اليوم`],live:live.length};
  }
  // أول مرة (ولا في يوم مفتوح): بنفتح يوم على الفور عشان نقفله
  if(!day){const r=await sb('business_days',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({started_by:String(by||'').slice(0,80)||null})});day=Array.isArray(r)?r[0]:r;}
  const now=new Date().toISOString();
  // اقفل كل الأوردرات المنتهية اللي لسه مقفولتش
  const done=await sb(`orders?locked_at=is.null&order_status=in.(${TERMINAL.join(',')})`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({locked_at:now,business_day_id:day.id})});
  const rows=Array.isArray(done)?done:[];
  const summary={orders:rows.length,delivered:rows.filter(o=>o.order_status!=='cancelled').length,cancelled:rows.filter(o=>o.order_status==='cancelled').length,
    total:Math.round(rows.filter(o=>o.order_status!=='cancelled').reduce((s,o)=>s+Number(o.total||0),0)*100)/100};
  // إنهاء اليوم بيقفل كمان كل الشيفتات اللي لسه مفتوحة (الموظف مبقاش يفضل شغّال بعد اليوم ما يخلص).
  summary.shifts_closed=await closeOpenShifts(now);
  // أرشفة الشكاوى: بتختفي من قايمة الموظف، والداتا تفضل للتقارير. لو العميل رد عليها الدالة بترجّعها مفتوحة.
  try{const cl=await sb('complaints?status=neq.closed',{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({status:'closed',closed_at:now})});summary.complaints_archived=Array.isArray(cl)?cl.length:0;}catch(e){summary.complaints_archived=0;}
  await sb(`business_days?id=eq.${enc(day.id)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'closed',ended_at:now,ended_by:String(by||'').slice(0,80)||null,summary})});
  return {ok:true,day:{...day,status:'closed',ended_at:now},summary};
}

// اليوم مقفول؟ = آخر يوم عمل اتقفل بـ "إنهاء اليوم" ولسه محدش بدأ يوم جديد.
// (لو الجدول لسه مش موجود، أو عمر ما اتعمل يوم: مش مقفول — مفيش حاجة بتتمنع.)
const DAY_CLOSED_MSG='اليوم مقفول — مفيش حاجة بتتغير ولا بيتبدأ شيفت لحد ما الكول سنتر يبدأ يوم عمل جديد';
async function isDayClosed(){
  try{const c=await current();return !!(c.ready&&c.day&&c.day.status==='closed')}catch(e){return false}
}
// بيرجّع [423,message] لو اليوم مقفول، وإلا null — بتتحط في أول أي إجراء بيغيّر حاجة.
async function dayErr(){return (await isDayClosed())?[423,DAY_CLOSED_MSG]:null}

// قفل تلقائي الساعة 8 الصبح (توقيت القاهرة): بس لو اليوم مفتوح ومفيش أي حاجة بتمنع القفل.
async function autoCloseDay(){
  const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date());
  const h=Number(p.find(x=>x.type==='hour').value)%24, m=Number(p.find(x=>x.type==='minute').value);
  if(h!==5||m>1)return {skipped:'time'};
  const c=await current();
  if(!c.ready||!c.open)return {skipped:'not-open'};
  const r=await endDay('تلقائي 5 ص');
  if(r.err)return {skipped:'blocked'};
  try{
    const L=require('./_lib');
    if(L.sendPush)await L.sendPush([{kind:'callcenter',url:'/call-center/'}],{title:'MAXS — اتقفل يوم العمل تلقائي',body:'الموظف نسي يقفل اليوم، فاتقفل الساعة 5 الصبح. لازم تبدأ يوم عمل جديد.',tag:'day-auto-close',url:'/call-center/',urgent:true});
  }catch(e){console.error('autoclose push',e.message)}
  return {closed:true,summary:r.summary};
}

module.exports={autoCloseDay,isLocked,lockErr,current,status,startDay,endDay,isDayClosed,dayErr,LOCKED_MSG,NO_TABLE,DAY_CLOSED_MSG};
