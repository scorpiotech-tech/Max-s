const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

test('SQL adds the hide / switch columns', ()=>{
  const q=R('supabase/2026-11-02_ratings_control.sql');
  assert.match(q,/orders add column if not exists rating_hidden/);
  assert.match(q,/item_ratings add column if not exists hidden/);
  assert.match(q,/site_settings add column if not exists ratings_enabled/);
});

test('call center: order-rating actions are branch-scoped and need the reports permission', ()=>{
  const s=R('api/callcenter.js'), i=s.indexOf("['rating_update','rating_hide','rating_delete']");
  assert.ok(i>0); const blk=s.slice(i,i+1400);
  assert.match(blk,/has\('reports'\)/); assert.match(blk,/orderInScopeCC\(/);
  assert.match(s,/rating:null,rating_comment:null,rated_at:null,rating_hidden:false/);   // delete → customer can rate again
});

test('call center: item stars + the global switch are for the all-branches manager only', ()=>{
  const s=R('api/callcenter.js');
  for(const a of ["action==='item_ratings_list'","action==='ratings_switch'"]){
    const i=s.indexOf(a); assert.ok(i>0,a); assert.match(s.slice(i,i+500),/manager\.branch_id\)return fail\(res,403/);
  }
  assert.match(s,/\['item_rating_update','item_rating_hide','item_rating_delete'\][\s\S]{0,400}manager\.branch_id\)return fail\(res,403/);
});

test('every rating control action is written to the operations log', ()=>{
  const A=require('../api/_audit'), a=R('api/_audit.js');
  for(const act of ['rating_update','rating_hide','rating_delete','item_rating_update','item_rating_hide','item_rating_delete','ratings_switch'])
    assert.match(a,new RegExp(act+':\\{run'),act);
  for(const op of ['rating_edit','rating_hide','rating_delete','item_rating_edit','item_rating_hide','item_rating_delete','ratings_switch']) assert.ok(A.LABELS[op],op);
});

test('hidden ratings and the switch are respected on the customer side', ()=>{
  const r=R('api/ratings.js');
  assert.match(r,/_visible_ratings/); assert.match(r,/visibleRatings/); assert.match(r,/enabled:false/);   // الفلترة بقت في _visible_ratings (مكان واحد)
  assert.equal((r.match(/ratingsEnabled\(\)\)return fail\(res,403/g)||[]).length,2);   // rate + rate_order refused while off
  const l=R('api/_lib.js');
  assert.match(l,/_visible_ratings/); assert.match(l,/visibleRatings/); assert.match(l,/if\(!await ratingsEnabled\(\)\) return \{\}/);
  assert.match(R('public/menu/js/04-cart.js'),/ratings-off/); assert.match(R('public/track/js/inline-1.js'),/ratings-off/);
  assert.match(R('public/menu/menu.css'),/\.ratings-off #ratingWrap/);
});

test('call center screen has edit / hide / delete + the switch', ()=>{
  const u=R('public/call-center/js/07-staff-more.js');
  for(const f of ['rtEdit','rtHide','rtDel','setRatingsSwitch','itemRtEdit','itemRtHide','itemRtDel']) assert.match(u,new RegExp('function '+f+'\\b'),f);
});
