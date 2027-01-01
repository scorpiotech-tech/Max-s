// One-time job: finds login codes / passwords that are still stored as PLAIN TEXT (not "scrypt:...") and replaces them with a hash.
// Accounts that already logged in once after the hashing update were converted automatically at that login (upgradeCode in api/_lib.js);
// this script covers the ones that never logged in since. Safe to run again (it only touches rows that are not hashed yet).
// Usage (from the project folder, with .env.local filled in):
//   node scripts/hash_legacy_codes.js          -> only COUNTS the rows (dry run), prints no codes
//   node scripts/hash_legacy_codes.js --apply  -> hashes them
// Note: changing a stored code invalidates that person's current login token (it carries a fingerprint of the stored code),
// so each affected admin / staff / call-center person simply logs in again. Run it when nobody is in the middle of a shift.
try{require('dotenv').config({path:'.env.local'})}catch{}
const {sb,hashCode,isLegacyCode}=require('../api/_lib');
const APPLY=process.argv.includes('--apply');
const TARGETS=[{table:'admins',col:'code_hash'},{table:'staff',col:'code_hash'},{table:'callcenter_managers',col:'code_hash'},{table:'customers',col:'pass_hash'}];
(async()=>{
  let found=0,done=0,failed=0;
  for(const {table,col} of TARGETS){
    let rows;
    try{ rows=await sb(`${table}?select=id,${col}&${col}=not.is.null&limit=5000`); }
    catch(e){ console.error(`${table}: could not be read (${e.message}) - skipped`); continue; }
    const legacy=(Array.isArray(rows)?rows:[]).filter(r=>isLegacyCode(r[col]));
    found+=legacy.length;
    console.log(`${table}: ${legacy.length} plain-text of ${Array.isArray(rows)?rows.length:0}`);
    if(!APPLY)continue;
    for(const r of legacy){
      try{
        const h=await hashCode(r[col]);
        // only if the row still holds the same plain value (nobody changed it meanwhile)
        const upd=await sb(`${table}?id=eq.${encodeURIComponent(r.id)}&${col}=eq.${encodeURIComponent(r[col])}`,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({[col]:h})});
        if(Array.isArray(upd)&&upd.length)done++; else failed++;
      }catch(e){ failed++; console.error(table,r.id,'left as is:',e.message); }
    }
  }
  console.log(APPLY?`Finished. Hashed ${done}, failed ${failed}.`:`Dry run: ${found} plain-text value(s) found. Run again with --apply to hash them.`);
})().catch(e=>{console.error(e);process.exit(1)});
