// Runs the same housekeeping that normally happens only when someone opens a screen:
//  - scheduled orders that are due move to their next status
//  - shifts past their limit are closed
// Call it from any scheduler (Vercel Cron on a paid plan, cron-job.org, UptimeRobot...):
//   GET https://YOUR-DOMAIN/api/cron   with header   Authorization: Bearer <CRON_SECRET>
// Set CRON_SECRET in the Vercel environment variables first. Without it this endpoint refuses everything.
const crypto=require('crypto');
const {json,fail,sb}=require('./_lib');
const SCH=require('./_sched');
const SHF=require('./_shifts');
const safeEq=(a,b)=>{const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)};
module.exports=async function(req,res){
  try{
    const secret=process.env.CRON_SECRET||'';
    const got=String(req.headers&&(req.headers.authorization||req.headers.Authorization)||'').replace(/^Bearer\s+/i,'');
    if(!secret||!safeEq(got,secret))return fail(res,401,'Unauthorized');
    const row=(await sb('site_settings?select=landing&id=eq.1&limit=1').catch(()=>[]))[0];
    const settings=(row&&row.landing&&row.landing.order_settings)||{};
    await SCH.sweep(settings,null);
    await SHF.sweepShifts();
    let expired=0;try{expired=await require('./kashier').expireUnpaid()}catch(e){console.error('expireUnpaid',e.message)}   // online orders nobody paid in time
    let backup=null;try{const t=await require('./_backup').tick();backup=t.ran?(t.cfg.last_ok?'ok':'failed'):'skipped'}catch(e){backup='error'}
    // Image cleanup is heavy and needs no more than once an hour: with a 1-minute scheduler it runs only in the first 2 minutes of each hour.
    let media='skipped';if(new Date().getUTCMinutes()<2){try{media=await require('./_mediaclean').run()}catch(e){media={error:true}}}
    let dayAuto=null;try{dayAuto=await require('./_dayclose').autoCloseDay()}catch(e){console.error('autoCloseDay',e.message);dayAuto={error:true}}
    return json(res,200,{ok:true,backup,media,dayAuto,expired,at:new Date().toISOString()});
  }catch(e){console.error(e);return fail(res,500,'Server error')}
};
