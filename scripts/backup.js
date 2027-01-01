// Full data backup: node scripts/backup.js   (needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in the environment)
// Writes backups/YYYY-MM-DD_HHMM/<table>.json. Keep the folder OUT of GitHub (it is in .gitignore) and copy it somewhere safe.
const fs=require('fs'),path=require('path');
const URL_=(process.env.SUPABASE_URL||'').replace(/\/$/,''),KEY=process.env.SUPABASE_SERVICE_ROLE_KEY||'';
if(!URL_||!KEY){console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.\nPowerShell:  $env:SUPABASE_URL="https://xxxx.supabase.co"; $env:SUPABASE_SERVICE_ROLE_KEY="..."');process.exit(1)}
const TABLES=['site_settings','admins','branches','menu_categories','menu_items','item_sizes','item_flavors','offers','payment_methods','delivery_areas','callcenter_managers','staff','branch_staff','customers','orders','order_items','complaints','shifts','google_reviews','points_ledger','push_subscriptions','item_ratings','branch_item_stops','branch_spice_stops','menu_new_config','menu_new_overrides','shift_config'];
(async()=>{
  const d=new Date(),p=n=>String(n).padStart(2,'0');
  const dir=path.join(__dirname,'..','backups',`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`);
  fs.mkdirSync(dir,{recursive:true}); let bad=0;
  for(const t of TABLES){
    const rows=[]; let from=0; const step=1000;
    try{
      for(;;){
        const r=await fetch(`${URL_}/rest/v1/${t}?select=*`,{headers:{apikey:KEY,Authorization:'Bearer '+KEY,Range:`${from}-${from+step-1}`,'Range-Unit':'items'}});
        if(!r.ok)throw new Error(r.status+' '+(await r.text()).slice(0,120));
        const b=await r.json(); rows.push(...b); if(b.length<step)break; from+=step;
      }
      fs.writeFileSync(path.join(dir,t+'.json'),JSON.stringify(rows));
      console.log('ok  ',t.padEnd(22),rows.length);
    }catch(e){bad++;console.error('FAIL',t,e.message)}
  }
  console.log(bad?`\nDone with ${bad} failed table(s).`:`\nAll tables saved in ${dir}`);
  process.exit(bad?1:0);
})();
