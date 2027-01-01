process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict');
const lib=require('../api/_lib');
let DB;
const H=3600*1000;
lib.sb=async(q,o)=>{
  const [table,qs]=String(q).split('?'); const params=new URLSearchParams(qs||'');
  if(table==='shift_config'){ if(DB.cfgMissing) throw new Error('relation does not exist'); return DB.cfg?[DB.cfg]:[]; }
  if(table==='shifts'&&o&&o.method==='PATCH'){ const id=decodeURIComponent(params.get('id').slice(3)); const r=DB.shifts.find(x=>x.id===id&&x.status==='open'); if(r) Object.assign(r,JSON.parse(o.body)); return null; }
  if(table==='shifts') return DB.shifts.filter(x=>x.status==='open').map(x=>({...x}));
  return [];
};
const SHF=require('../api/_shifts');
const reset=(cfg,shifts)=>{ DB={cfg,shifts,cfgMissing:false}; SHF.clearShiftCfgCache(); };

test('shift past hours+grace is closed at the limit, shift inside the window stays open',async()=>{
  const now=Date.now();
  reset({max_hours:9,grace_minutes:30},[
    {id:'old',status:'open',started_at:new Date(now-12*H).toISOString(),break_seconds:0,break_started_at:null},
    {id:'ok',status:'open',started_at:new Date(now-9.2*H).toISOString(),break_seconds:0,break_started_at:null},
  ]);
  const n=await SHF.sweepShifts({force:true});
  assert.equal(n,1);
  const old=DB.shifts.find(s=>s.id==='old'), ok=DB.shifts.find(s=>s.id==='ok');
  assert.equal(old.status,'closed'); assert.equal(old.auto_closed,true);
  assert.equal(new Date(old.ended_at).getTime(),new Date(old.started_at).getTime()+9.5*H);   // closed AT the limit, not "now"
  assert.equal(ok.status,'open');
});
test('break time does not count toward the limit',async()=>{
  const now=Date.now();
  reset({max_hours:9,grace_minutes:30},[{id:'b',status:'open',started_at:new Date(now-10*H).toISOString(),break_seconds:3600,break_started_at:null}]);
  assert.equal(await SHF.sweepShifts({force:true}),0);   // 10h elapsed - 1h break = 9h < 9.5h
});
test('0 hours or missing table = no automatic closing',async()=>{
  const now=Date.now(); const long=[{id:'x',status:'open',started_at:new Date(now-30*H).toISOString(),break_seconds:0,break_started_at:null}];
  reset({max_hours:0,grace_minutes:30},long); assert.equal(await SHF.sweepShifts({force:true}),0);
  reset(null,long); DB.cfgMissing=true; SHF.clearShiftCfgCache(); assert.equal(await SHF.sweepShifts({force:true}),0);
  assert.equal(DB.shifts[0].status,'open');
});
test('an open break is capped at 2 hours so a forgotten break cannot keep a shift alive forever',async()=>{
  const now=Date.now();
  reset({max_hours:9,grace_minutes:0},[{id:'br',status:'open',started_at:new Date(now-14*H).toISOString(),break_seconds:0,break_started_at:new Date(now-6*H).toISOString()}]);
  assert.equal(await SHF.sweepShifts({force:true}),1);   // 14h - capped 2h break = 12h > 9h
});
