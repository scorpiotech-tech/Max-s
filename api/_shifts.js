// Shift length limit: max hours + grace minutes (set by admin). After that an open shift is closed automatically,
// so a branch does not look "open" all night because someone forgot to press end-shift.
// Break time does not count toward the limit (an open break counts at most 2 hours).
const {sb}=require('./_lib');
let cfgCache={at:0,v:null}, lastSweep=0;
const OPEN_BREAK_CAP_MS=2*3600*1000;
async function getShiftConfig(fresh){
  if(!fresh&&cfgCache.v&&Date.now()-cfgCache.at<30000)return cfgCache.v;
  let v={enabled:false,maxHours:9,graceMinutes:30};    // table missing (SQL not run yet) => no auto-close
  try{const r=await sb('shift_config?select=max_hours,grace_minutes&id=eq.1&limit=1');if(r&&r[0])v={enabled:Number(r[0].max_hours)>0,maxHours:Number(r[0].max_hours),graceMinutes:Number(r[0].grace_minutes||0)};}catch(e){}
  cfgCache={at:Date.now(),v};return v;
}
function breakMs(s,now){return Number(s.break_seconds||0)*1000+(s.break_started_at?Math.min(OPEN_BREAK_CAP_MS,Math.max(0,now-new Date(s.break_started_at).getTime())):0)}
function shiftLimitAt(s,cfg,now=Date.now()){return new Date(s.started_at).getTime()+breakMs(s,now)+(cfg.maxHours*3600+cfg.graceMinutes*60)*1000}
async function sweepShifts(opts={}){
  const now=Date.now();
  if(!opts.force&&now-lastSweep<15000)return 0;lastSweep=now;
  const cfg=await getShiftConfig(!!opts.force);if(!cfg.enabled)return 0;
  const open=await sb('shifts?select=id,started_at,break_seconds,break_started_at,breaks&status=eq.open&limit=500').catch(()=>[]);
  let n=0;
  for(const s of open){
    const lim=shiftLimitAt(s,cfg,now);if(now<=lim)continue;
    await sb(`shifts?id=eq.${encodeURIComponent(s.id)}&status=eq.open`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({ended_at:new Date(lim).toISOString(),status:'closed',break_seconds:Math.floor(breakMs(s,now)/1000),break_started_at:null,auto_closed:true,breaks:(()=>{const a=Array.isArray(s.breaks)?s.breaks.slice():[];if(s.break_started_at){const st=new Date(s.break_started_at).getTime(),en=Math.max(st,Math.min(new Date(lim).getTime(),st+OPEN_BREAK_CAP_MS));a.push({started_at:s.break_started_at,ended_at:new Date(en).toISOString(),duration_seconds:Math.floor((en-st)/1000)})}return a})()})}).then(()=>{n++}).catch(()=>{});
  }
  return n;
}
function clearShiftCfgCache(){cfgCache={at:0,v:null}}
// Open shifts that cover a branch: staff of that branch + staff on "all branches" (their shift has branch_id = null, so it covers every branch).
// opts.noBreak=true -> ignore people currently on a break.  Returns [{id,staff_id}].
async function openShiftsFor(branchId,opts={}){
  if(await require('./_dayclose').isDayClosed().catch(()=>false))return [];   // اليوم مقفول = الفروع مقفولة (لحد بداية يوم عمل جديد)
  const brk=opts.noBreak?'&break_started_at=is.null':'';
  const own=branchId?await sb(`shifts?select=id,staff_id&branch_id=eq.${encodeURIComponent(branchId)}&status=eq.open${brk}`).catch(()=>[]):[];
  const all=await sb(`shifts?select=id,staff_id&branch_id=is.null&status=eq.open${brk}`).catch(()=>[]);
  // legacy: shift opened while the account was linked to the fake branch "كل الفروع" -> it covers every branch too
  let legacy=[];try{const AB=await require('./_lib').allBranchId();if(AB)legacy=await sb(`shifts?select=id,staff_id&branch_id=eq.${encodeURIComponent(AB)}&status=eq.open${brk}`).catch(()=>[]);}catch(e){}
  return [...(Array.isArray(own)?own:[]),...(Array.isArray(all)?all:[]),...(Array.isArray(legacy)?legacy:[])];
}
module.exports={getShiftConfig,shiftLimitAt,sweepShifts,clearShiftCfgCache,openShiftsFor};
