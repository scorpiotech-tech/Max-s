// Staff accounts are "all branches" by default now (api/staff.js, STAFF_SINGLE_BRANCH unset).
// Tests that check the OLD per-branch binding (branch isolation, stops, areas, requests, reports, end of shift)
// run in the single-branch mode, which is the supported way back (STAFF_SINGLE_BRANCH=1). The env var is read per request,
// so it is set only for the duration of the test and restored afterwards.
const test=require('node:test');
function testSB(name,fn){
  return test(name,async(t)=>{
    const old=process.env.STAFF_SINGLE_BRANCH; process.env.STAFF_SINGLE_BRANCH='1';
    try{ return await fn(t); }
    finally{ if(old===undefined) delete process.env.STAFF_SINGLE_BRANCH; else process.env.STAFF_SINGLE_BRANCH=old; }
  });
}
module.exports={testSB};
