const test=require('node:test'),assert=require('node:assert'),fs=require('fs'),path=require('path');
const rd=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
// Admin has a staff-page colour section and every control it shows is applied by the staff page.
test('admin look panel has the staff section (colours, status colours, sliders, effects) and switches the preview to staff',()=>{
  const a=rd('public/admin/js/03-look.js');
  assert.match(a,/data-pv-sec', 'staff'/); assert.match(a,/COLOR_LABELS\.staff\.map/); assert.match(a,/NUMBER_LABELS\.staff\.map/);
  assert.match(a,/effects\.staff, '/); assert.match(a,/'callcenter', 'complaints', 'track', 'staff'/);
  assert.match(a,/state\.config\.staff_ui/);
});
test('every staff colour key from Admin is one the engine cleans and sets as a --s-* variable used by staff css',()=>{
  const e=rd('public/shared/site-engine.js'), a=rd('public/admin/js/03-look.js');
  const css=rd('public/staff/staff-base.css')+rd('public/staff/staff-late.css');
  const keys=[...a.slice(a.indexOf('staff: [\n'),a.indexOf('var NUMBER_LABELS')).matchAll(/\['(\w+)', '/g)].map(m=>m[1]);
  assert.equal(keys.length,12);
  const cleanList=e.match(/staff:\s+\['base'[^\]]*\]/)[0];
  keys.forEach(k=>assert.ok(cleanList.includes("'"+k+"'"),k+' is not cleaned by the engine'));
  ['--s-base','--s-header','--s-tab','--s-tab-text','--s-accent','--s-accent-text','--s-panel','--s-frame','--s-frame-width','--s-card','--s-line','--s-text','--s-muted','--s-radius'].forEach(v=>{
    assert.ok(e.includes("set('"+v+"'"),v+' is not set by the engine'); assert.ok(css.includes('var('+v),v+' is not used by the staff css');
  });
});
test('staff status colours: defaults, cleaning, saved with the config, applied on the staff page only',()=>{
  const e=rd('public/shared/site-engine.js');
  assert.match(e,/staff_ui: \{ gold: '#f5c518', green: '#39d98a', red: '#ff5c70', blue: '#6ca8ff', orange: '#ff9d3d' \}/);
  assert.match(e,/staff_ui: cleanStaffUi2\(config\.staff_ui\)/);
  assert.match(e,/pageName === 'staff' && config\.staff_ui/);
  assert.match(rd('public/admin/js/07-save.js'),/config: state\.config/);   // the whole config (incl. staff_ui) is saved
});
