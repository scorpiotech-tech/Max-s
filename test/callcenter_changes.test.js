// Call-center manager changes: (1) no staff accounts here (admin only) (2) complaint chat hidden behind a button (3) items sold + Excel
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('fs'), path=require('path'), vm=require('vm');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
const R=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

let DB, WRITES;
// «يوم» الأوردر بتوقيت القاهرة (زي التقرير نفسه): لو الساعة عدّت نص الليل بالقاهرة والـ UTC لسه في اليوم اللي فات، اليومين بيفترقوا — فبنحسب من تاريخ القاهرة.
const iso=(daysAgo,hour=12)=>{ const day=new Date(Date.now()-daysAgo*864e5).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'}); const d=new Date(day+'T00:00:00Z'); d.setUTCHours(hour,0,0,0); return d.toISOString(); };
function reset(perms){
  WRITES=[];
  DB={ callcenter_managers:[{id:'cmAll',name:'All',phone:'0100',active:true,branch_id:null,permissions:perms||{reports:true,staff:true}},
                            {id:'cmB1',name:'B1',phone:'0101',active:true,branch_id:'b1',permissions:perms||{reports:true,staff:true}},
                            {id:'cmNone',name:'None',phone:'0102',active:true,branch_id:null,permissions:{orders:true}}],
       staff:[{id:'sB',name:'B1',phone:'0103',active:true,branch_id:'b1'}], branches:[{id:'b1',name:'فرع 1',active:true},{id:'b2',name:'فرع 2',active:true}],
       site_settings:[{id:1,landing:{}}], shifts:[], business_days:[], order_items:[] };
}
const line=(o,item,name,size,price,qty,status='delivered',branch='b1',created=iso(0))=>({id:o+item+size+price,item_id:item,name_snapshot:name,size_snapshot:size,price_snapshot:price,qty,orders:{created_at:created,order_status:status,branch_id:branch}});
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0], params=new URLSearchParams(String(q).split('?')[1]||'');
  if(o&&o.method){ WRITES.push({table,method:o.method,q:String(q),body:o.body?JSON.parse(o.body):null}); return null; }
  if(table==='order_items'){
    return DB.order_items.filter(r=>{ for(const [col,val] of params){ if(!col.startsWith('orders.'))continue; const v=r.orders[col.slice(7)];
      if(val.startsWith('gte.')&&!(String(v)>=decodeURIComponent(val.slice(4))))return false; if(val.startsWith('lt.')&&!(String(v)<decodeURIComponent(val.slice(3))))return false; if(val.startsWith('eq.')&&String(v)!==decodeURIComponent(val.slice(3)))return false; } return true; });
  }
  let rows=(DB[table]||[]).filter(r=>{ for(const [col,val] of params){ if(['select','order','limit','offset'].includes(col)||!(col in r))continue; if(val.startsWith('eq.')&&String(r[col])!==decodeURIComponent(val.slice(3)))return false; } return true; });
  return JSON.parse(JSON.stringify(rows));
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:{mode:'manual',manualOpen:true,scheduling:{}}},loyalty:{enabled:false}});
lib.allBranchId=async()=>null;
const ccApi=require('../api/callcenter');
function call(method,url,body,who){
  const req=Readable.from([JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers={authorization:'Bearer '+lib.issue('callcenter',who)}; req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{ const res={statusCode:200,setHeader(){},end(b){resolve({status:this.statusCode,json:b?JSON.parse(b):null})}}; Promise.resolve(ccApi(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}

// ---------------- 1) staff accounts: admin only ----------------
test('1) the call-center manager has no staff-accounts endpoints any more (list / save / toggle) and nothing is written to staff',async()=>{
  reset();
  for(const a of ['staff','staff_save','staff_toggle']){ WRITES=[]; const r=await call('POST','/api/callcenter?action='+a,{id:'sB',active:false,name:'x',phone:'01000000000',code:'123456'},'cmAll'); assert.notEqual(r.status,200,a); assert.equal(WRITES.filter(w=>w.table==='staff').length,0,a); }
});
test('1) the staff tab, its form and its functions are gone from the call-center page; staff MONITORING and sounds stay; the admin list matches',()=>{
  const nav=R('public/call-center/js/02-nav-orders.js'), staff=R('public/call-center/js/07-staff-more.js'), admin=R('public/admin/js/03-look.js');
  assert.ok(!nav.includes("['staff','👥','الموظفين','staff']")); assert.ok(!/staff:loadStaff/.test(nav));
  for(const f of ['loadStaff','saveStaffCC','addStaffCC','toggleStaff'])assert.ok(!new RegExp('function '+f+'\\(').test(staff),f);
  assert.ok(!staff.includes('new-cc-st-name'));
  assert.ok(nav.includes("['staff_monitor'")&&nav.includes("['sounds'"));
  assert.ok(!admin.includes("['staff', '👥', 'الموظفين']")); assert.ok(admin.includes("['staff_monitor', '📡'"));
});
test('1) staff accounts still exist in the ADMIN page (حسابات الموظفين)',()=>{ assert.match(R('public/admin/index.html'),/data-tab="teamaccounts">حسابات الموظفين/); });

// ---------------- 2) complaints: chat behind a button ----------------
function loadComplaintsCode(){
  const ctx={window:{},$:id=>ctx.__els[id],esc:s=>String(s??''),cNo:c=>c.complaint_no||'1',toast(){},api(){},ccPaint(){},ccBranchBar:async()=>'',ccDateBar:()=>'',ccQ:()=>'',console,__els:{}};
  vm.createContext(ctx);
  vm.runInContext(R('public/call-center/js/04-complaints-reports.js')+'\nthis.__f={complaintRow,toggleComplaintChat};',ctx);
  return ctx;
}
const complaint=(n)=>({id:'c1',customer_name:'علي',phone:'0100',branch_name:'فرع 1',status:'in_progress',message:'الأكل اتأخر',created_at:new Date().toISOString(),
  chat:[{type:'customer',kind:'text',text:'الأكل اتأخر'}].concat(Array.from({length:n},(_,i)=>({type:i%2?'customer':'staff',kind:'text',text:'رسالة '+(i+1)})))});
test('2) a long chat is NOT printed: only the complaint text and a "عرض المحادثة (N)" button; the chat sits in a hidden box',()=>{
  const ctx=loadComplaintsCode(), html=ctx.__f.complaintRow(complaint(12));
  assert.match(html,/💬 عرض المحادثة \(12\)/); assert.match(html,/class="cchat-box" id="cchat-c1" hidden>/);
  assert.ok(html.indexOf('الأكل اتأخر')<html.indexOf('cchat-box'),'the complaint text is shown above the button'); assert.equal((html.match(/الأكل اتأخر/g)||[]).length,1,'the first message is not repeated');
  assert.ok(html.includes('👤 الموظف')&&html.includes('🙋 العميل'),'every message says who wrote it');
  assert.ok(html.includes('replyComplaint(')&&html.includes('closeComplaintCC('),'reply / close stay available');
});
test('2) no chat -> no button; an opened chat stays opened when the list refreshes; the button toggles the box and its label',()=>{
  const ctx=loadComplaintsCode();
  assert.ok(!ctx.__f.complaintRow(complaint(0)).includes('cchat-btn'),'nothing to show -> no button');
  ctx.window._ccChatOpen={c1:true}; let html=ctx.__f.complaintRow(complaint(3)); assert.ok(!/cchat-c1"[^>]*hidden/.test(html)); assert.ok(html.includes('إخفاء المحادثة'));
  ctx.window._ccChatOpen={};
  const box={hidden:true,children:{length:3}}, btn={textContent:''}; ctx.__els={'cchat-c1':box,'cchat-btn-c1':btn};
  ctx.__f.toggleComplaintChat('c1'); assert.equal(box.hidden,false); assert.equal(btn.textContent,'إخفاء المحادثة');
  ctx.__f.toggleComplaintChat('c1'); assert.equal(box.hidden,true); assert.equal(btn.textContent,'💬 عرض المحادثة (3)');
});

// ---------------- 3) items sold ----------------
test('3) items_sold: grouped by id + name + size + unit price; cancelled / rejected / awaiting orders and other days are NOT counted; totals add up',async()=>{
  reset();
  DB.order_items=[ line('o1','m1','برجر','كبير',100,2), line('o2','m1','برجر','كبير',100,1), line('o3','m1','برجر','صغير',70,3), line('o4','m2','بيتزا','',150,1),
    line('o5','m1','برجر','كبير',100,5,'cancelled'), line('o6','m2','بيتزا','',150,4,'rejected'), line('o7','m2','بيتزا','',150,9,'awaiting_deposit'), line('o8','m2','بيتزا','',150,9,'awaiting_approval'),
    line('o9','m1','برجر','كبير',100,7,'delivered','b1',iso(3)) ];
  const r=await call('GET','/api/callcenter?action=items_sold',null,'cmAll'); assert.equal(r.status,200,JSON.stringify(r.json));
  const rows=r.json.data.rows;
  assert.deepEqual(rows.map(x=>[x.item_id,x.name,x.size,x.unit_price,x.qty,x.amount]),[['m1','برجر','صغير',70,3,210],['m1','برجر','كبير',100,3,300],['m2','بيتزا','',150,1,150]]);
  assert.equal(r.json.data.total_qty,7); assert.equal(r.json.data.total_amount,660);
});
test('3) items_sold: the date range works, a branch manager only sees his own branch, and it needs the reports permission',async()=>{
  reset(); DB.order_items=[ line('a','m1','برجر','',100,2,'delivered','b1',iso(0)), line('b','m1','برجر','',100,4,'delivered','b2',iso(0)), line('c','m1','برجر','',100,10,'delivered','b1',iso(2)) ];
  const d=n=>new Date(Date.now()-n*864e5).toLocaleDateString('en-CA',{timeZone:'Africa/Cairo'});
  let r=await call('GET','/api/callcenter?action=items_sold&from='+d(2)+'&to='+d(0),null,'cmAll'); assert.equal(r.json.data.total_qty,16);
  r=await call('GET','/api/callcenter?action=items_sold&from='+d(2)+'&to='+d(0),null,'cmB1'); assert.equal(r.json.data.total_qty,12,'branch b1 only (2 + 10)');
  r=await call('GET','/api/callcenter?action=items_sold',null,'cmAll'); assert.equal(r.json.data.total_qty,6,'default = today');
  r=await call('GET','/api/callcenter?action=items_sold',null,'cmNone'); assert.equal(r.status,403);
});
test('3) the page: a tab for it (reports permission), a table with ID / qty / unit price / total, and an Excel button with a total row',()=>{
  const nav=R('public/call-center/js/02-nav-orders.js'), js=R('public/call-center/js/04-complaints-reports.js'), admin=R('public/admin/js/03-look.js');
  assert.ok(nav.includes("['items_sold','🧮','الأصناف المباعة','reports']")); assert.ok(/items_sold:loadItemsSold/.test(nav)); assert.ok(admin.includes("['items_sold', '🧮', 'الأصناف المباعة']"));
  assert.ok(js.includes('function loadItemsSold(')&&js.includes('function itemsSoldExport('));
  for(const h of ['<th>ID</th>','<th>الكمية</th>','<th>سعر الوحدة</th>','<th>الإجمالي</th>'])assert.ok(js.includes(h),h);
  assert.ok(js.includes('itemsSoldExport()')&&js.includes("MaxsXlsx.download('maxs-items-sold_'")&&js.includes('total:true'));
});
