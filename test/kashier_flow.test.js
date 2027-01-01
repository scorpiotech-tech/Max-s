// Online payment through Kashier (api/kashier.js): order waits hidden, Kashier confirms by signed webhook, deposit paid online, expiry.
process.env.SUPABASE_URL='http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY='x'; process.env.MAXS_TOKEN_SECRET='test-secret-test-secret-test-secret';
process.env.KASHIER_MID='MID-1-1'; process.env.KASHIER_API_KEY='11111'; process.env.KASHIER_MODE='test'; process.env.SITE_URL='https://www.mrmaxs.com';
const test=require('node:test'), assert=require('node:assert/strict'), crypto=require('crypto');
const {Readable}=require('node:stream');
const lib=require('../api/_lib');
let DB, WRITES, SETTINGS, PUSH;
const UUID='11111111-1111-4111-8111-111111111111';
function reset(){
  WRITES=[]; PUSH=[]; SETTINGS={mode:'manual',manualOpen:true,scheduling:{}};
  DB={
    branches:[{id:'b1',name:'فرع 1',active:true,hours:[]}],
    shifts:[{id:'sh1',branch_id:'b1',staff_id:'s1',status:'open',break_started_at:null}],
    customers:[{id:'cu1',phone:'01012345678',name:'Ali',pass_hash:'x',points:0,order_count:0}], orders:[],
    menu_items:[{id:'m1',name:'Burger',price:100,offer:{},active:true,category_id:'c1'}],
    menu_categories:[{id:'c1',active:true}],
    item_sizes:[{id:'s0',item_id:'m1',name:'Single',extra_price:0,active:true}], item_flavors:[],
    offers:[], payment_methods:[{id:'p1',type:'cash',active:true,name:'كاش'},{id:'p2',type:'online',active:true,name:'دفع أونلاين'}],
    delivery_areas:[], order_items:[], branch_item_stops:[], points_ledger:[],
  };
}
function match(r,params){
  for(const [col,val] of params){
    if(['select','order','limit'].includes(col)||!(col in r))continue;
    if(val==='not.is.null'&&r[col]==null)return false; if(val==='is.null'&&r[col]!=null)return false;
    if(val.startsWith('eq.')&&String(r[col])!==decodeURIComponent(val.slice(3)))return false;
    if(val.startsWith('neq.')&&String(r[col])===decodeURIComponent(val.slice(4)))return false;
    if(val.startsWith('in.(')&&!val.slice(4,-1).split(',').map(decodeURIComponent).includes(String(r[col])))return false;
    if(val.startsWith('gte.')&&!(String(r[col])>=decodeURIComponent(val.slice(4))))return false;
    if(val.startsWith('lt.')&&!(String(r[col])<decodeURIComponent(val.slice(3))))return false;
  }
  return true;
}
lib.sb=async(q,o)=>{
  const table=String(q).split('?')[0], params=new URLSearchParams(String(q).split('?')[1]||'');
  if(o&&o.method==='POST'){
    const body=JSON.parse(o.body); WRITES.push({table,body});
    if(table==='orders'){const row={id:'ord'+(DB.orders.length+1),created_at:new Date().toISOString(),...body}; DB.orders.push(row); return [JSON.parse(JSON.stringify(row))];}
    if(table==='customers'){const c={id:'cu9',points:0,order_count:0,...body};DB.customers.push(c);return [c];}
    return null;
  }
  if(o&&o.method==='PATCH'){
    const body=JSON.parse(o.body); WRITES.push({table,patch:body,q:String(q)});
    const rows=(DB[table]||[]).filter(r=>match(r,params)); rows.forEach(r=>Object.assign(r,body));
    return JSON.parse(JSON.stringify(rows));
  }
  if(o&&o.method==='DELETE'){DB[table]=(DB[table]||[]).filter(r=>!match(r,params));return [];}
  let rows=(DB[table]||[]).filter(r=>match(r,params));
  const sel=params.get('select')||'*', cols=sel==='*'||sel.includes('*')||sel.includes('(')?null:sel.split(',');
  return JSON.parse(JSON.stringify(rows)).map(r=>cols?Object.fromEntries(cols.filter(c=>c in r).map(c=>[c,r[c]])):r);
};
lib.first=async p=>{const d=await lib.sb(p+'&limit=1');return Array.isArray(d)?d[0]||null:null;};
lib.getState=async()=>({landing:{order_settings:SETTINGS},loyalty:{enabled:false}});
lib.customerFromToken=async(req,phone)=>DB.customers.find(c=>c.phone===String(phone||'').replace(/\D/g,''))||null;
lib.customerFromTokenStrict=async()=>null;
lib.allBranchId=async()=>null;
lib.privateUpload=async p=>'/private/'+p;
lib.notifyNewOrder=async o=>{PUSH.push({kind:'new',...o});};
lib.notifyOrderStatus=async(id,status)=>{PUSH.push({kind:'status',id,status});};
const orders=require('../api/orders'), K=require('../api/kashier');
function call(handler,method,url,body,headers){
  const req=Readable.from([typeof body==='string'?body:JSON.stringify(body||{})]); req.method=method; req.url=url; req.headers=headers||{}; req.socket={remoteAddress:'9.9.9.'+Math.floor(Math.random()*250)};
  return new Promise(resolve=>{ const h={}; const res={statusCode:200,setHeader(k,v){h[k.toLowerCase()]=v},end(b){let j=null;try{j=b?JSON.parse(b):null}catch{} resolve({status:this.statusCode,json:j,headers:h})}}; Promise.resolve(handler(req,res)).catch(e=>resolve({status:500,json:{error:e.message}})); });
}
const create=(over={})=>call(orders,'POST','/api/orders?action=create',{customer:{name:'Ali',phone:'01012345678'},order_type:'pickup',branch_id:'b1',payment_method_id:'p2',password:'secret123',items:[{id:'m1',qty:2,size_id:'s0'}],...over});
// signed webhook exactly like Kashier builds it
function webhook(orderId,over={},key){
  const data={amount:200,channel:'online | e-commerce',currency:'EGP',kashierOrderId:'k-1',merchantOrderId:orderId,method:'card',orderReference:'R1',status:'SUCCESS',transactionId:'TX-1',transactionResponseCode:'00',
    card:{cardInfo:{cardBrand:'Visa',maskedCard:'411111******1111'}},...over};
  data.signatureKeys=['amount','channel','currency','kashierOrderId','merchantOrderId','method','orderReference','status','transactionId','transactionResponseCode'];
  const payload=data.signatureKeys.slice().sort().map(k=>k+'='+encodeURIComponent(String(data[k])).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())).join('&');
  const sig=crypto.createHmac('sha256',key||'11111').update(payload).digest('hex');
  return call(K,'POST','/api/kashier?action=webhook',{event:'pay',data},{'x-kashier-signature':sig});
}
async function onlineOrder(){ reset(); const r=await create(); assert.equal(r.status,200); DB.orders[0].id=UUID; return r; }

test('hash and signature match the examples in the Kashier docs',()=>{
  const data={amount:1,channel:'online | e-commerce',currency:'EGP',kashierOrderId:'9ad06b17-755b-4e21-9774-aff3e2726ac9',merchantOrderId:'1653481557813',method:'card',orderReference:'TEST-ORD-38855',status:'SUCCESS',transactionId:'TX-249893963',transactionResponseCode:'00',
    signatureKeys:['status','amount','channel','currency','kashierOrderId','merchantOrderId','method','orderReference','transactionId','transactionResponseCode']};
  assert.equal(K.verifyWebhook({event:'pay',data},'9610477b2255b2a8ef84fd89adfaa5f1305ff9c20324205851890f1ea03109f4'),true);
  assert.equal(K.verifyWebhook({event:'pay',data},'0'.repeat(64)),false);
  assert.equal(crypto.createHmac('sha256','11111').update('/?payment=mid-0-1.99.20.EGP').digest('hex'),'606a8a1307d64caf4e2e9bb724738f115a8972c27eccb2a8acd9194c357e4bec');
});

test('online order: saved as awaiting_payment, NO receipt needed, NO staff push, pay link carries the server-computed amount',async()=>{
  reset(); const r=await create();
  assert.equal(r.status,200); const d=r.json.data;
  assert.equal(d.awaiting_payment,true); assert.equal(d.status,'awaiting_payment'); assert.equal(d.pay_kind,'online'); assert.equal(d.pay_due,200);
  const o=DB.orders[0]; assert.equal(o.order_status,'awaiting_payment'); assert.equal(o.pay_kind,'online'); assert.equal(o.kashier_amount,200); assert.equal(o.payment_status,'pending'); assert.equal(o.payment_screenshot_url,null);
  assert.equal(PUSH.filter(p=>p.kind==='new').length,0,'branch must not be notified before payment');
  const u=new URL(d.pay_url); assert.equal(u.searchParams.get('amount'),'200'); assert.equal(u.searchParams.get('merchantId'),'MID-1-1'); assert.equal(u.searchParams.get('mode'),'test');
  assert.equal(u.searchParams.get('hash'),crypto.createHmac('sha256','11111').update(`/?payment=MID-1-1.${u.searchParams.get('orderId')}.200.EGP`).digest('hex'));
  assert.equal(u.searchParams.get('merchantRedirect'),'https://www.mrmaxs.com/api/kashier?action=return');
});

test('a client can not choose the amount: price comes from the DB, not from the browser',async()=>{
  reset(); const r=await create({total:1,amount:1,items:[{id:'m1',qty:3,size_id:'s0'}]});
  assert.equal(r.status,200); assert.equal(DB.orders[0].kashier_amount,300);
});

test('Kashier keys missing: online order is refused, nothing saved',async()=>{
  reset(); const k=process.env.KASHIER_API_KEY; process.env.KASHIER_API_KEY='';
  try{ const r=await create(); assert.equal(r.status,503); assert.equal(DB.orders.length,0); } finally { process.env.KASHIER_API_KEY=k; }
});

test('webhook: bad signature is refused and the order stays unpaid',async()=>{
  await onlineOrder(); const r=await webhook(UUID,{}, 'wrong-key');
  assert.equal(r.status,401); assert.equal(DB.orders[0].order_status,'awaiting_payment'); assert.equal(PUSH.length,0);
});

test('webhook SUCCESS with the right amount: order becomes NEW, paid online, method saved, branch + customer notified once',async()=>{
  await onlineOrder(); const r=await webhook(UUID);
  assert.equal(r.status,200);
  const o=DB.orders[0]; assert.equal(o.order_status,'new'); assert.equal(o.payment_status,'confirmed');
  assert.equal(o.pay_method,'card'); assert.equal(o.pay_card_brand,'Visa'); assert.equal(o.pay_last4,'1111'); assert.equal(o.kashier_txn_id,'TX-1'); assert.equal(o.paid_amount,200);
  const n=PUSH.filter(p=>p.kind==='new'); assert.equal(n.length,1); assert.match(n[0].bodyExtra,/مدفوع أونلاين/); assert.match(n[0].bodyExtra,/Visa \*\*\*\*1111/);
  assert.ok(PUSH.some(p=>p.kind==='status'&&p.status==='payment_confirmed'));
  // Kashier retries the same event: acknowledged with 409 and nothing happens twice
  const again=await webhook(UUID); assert.equal(again.status,409); assert.equal(PUSH.filter(p=>p.kind==='new').length,1);
});

test('webhook with another amount: order stays hidden and is flagged, branch is not notified',async()=>{
  await onlineOrder(); const r=await webhook(UUID,{amount:50});
  assert.equal(r.status,200); assert.equal(DB.orders[0].order_status,'awaiting_payment'); assert.equal(DB.orders[0].payment_status,'amount_mismatch'); assert.equal(PUSH.length,0);
});

test('webhook FAILURE: nothing is confirmed (event name is not a success signal)',async()=>{
  await onlineOrder(); const r=await webhook(UUID,{status:'FAILURE'});
  assert.equal(r.status,200); assert.equal(DB.orders[0].order_status,'awaiting_payment'); assert.equal(DB.orders[0].kashier_last_status,'FAILURE'); assert.equal(PUSH.length,0);
});

test('payment arriving after the order expired: stays cancelled and is flagged for a manual refund',async()=>{
  await onlineOrder(); DB.orders[0].order_status='cancelled'; const r=await webhook(UUID);
  assert.equal(r.status,200); assert.equal(DB.orders[0].order_status,'cancelled'); assert.equal(DB.orders[0].payment_status,'paid_late'); assert.equal(PUSH.filter(p=>p.kind==='new').length,0);
});

test('browser return: signed + SUCCESS confirms (same code, idempotent) and goes to /track; unsigned goes to /track?pay=unknown',async()=>{
  await onlineOrder();
  const qs=`paymentStatus=SUCCESS&cardDataToken=&maskedCard=411111******1111&merchantOrderId=${UUID}&orderId=k1&cardBrand=Visa&orderReference=R&transactionId=TX-9&amount=200&currency=EGP`;
  const sig=crypto.createHmac('sha256','11111').update(qs).digest('hex');
  const ok=await call(K,'GET',`/api/kashier?action=return&${qs}&signature=${sig}&mode=test`);
  assert.equal(ok.status,302); assert.equal(ok.headers.location,'https://www.mrmaxs.com/track?pay=ok'); assert.equal(DB.orders[0].order_status,'new');
  const bad=await call(K,'GET',`/api/kashier?action=return&${qs}&signature=${'0'.repeat(64)}&mode=test`);
  assert.equal(bad.headers.location,'https://www.mrmaxs.com/track?pay=unknown');
  await onlineOrder(); const forged=await call(K,'GET',`/api/kashier?action=return&${qs.replace('amount=200','amount=1')}&signature=${sig}`);
  assert.equal(forged.headers.location,'https://www.mrmaxs.com/track?pay=unknown'); assert.equal(DB.orders[0].order_status,'awaiting_payment');
});

test('cash order that needs a deposit: the deposit amount is paid online, order waits hidden, then becomes NEW with the cash rest',async()=>{
  reset(); const big={items:[{id:'m1',qty:16,size_id:'s0'}],payment_method_id:'p1'};   // 1600 >= deposit limit 1500
  const no=await create(big); assert.equal(no.status,409); assert.equal(no.json.need_deposit,true); assert.equal(DB.orders.length,0);
  const bad=await create({...big,deposit:{amount:5000}}); assert.equal(bad.status,400);
  const none=await create({...big,deposit:{amount:0}}); assert.equal(none.status,400);
  const r=await create({...big,deposit:{amount:500}}); assert.equal(r.status,200);
  assert.equal(r.json.data.awaiting_payment,true); assert.equal(r.json.data.pay_kind,'deposit'); assert.equal(r.json.data.pay_due,500);
  const o=DB.orders[0]; o.id=UUID; assert.equal(o.order_status,'awaiting_payment'); assert.equal(o.deposit_amount,500); assert.equal(o.kashier_amount,500); assert.equal(PUSH.filter(p=>p.kind==='new').length,0);
  assert.equal(new URL(r.json.data.pay_url).searchParams.get('amount'),'500');
  const w=await webhook(UUID,{amount:500}); assert.equal(w.status,200);
  assert.equal(o.order_status,'new'); assert.equal(o.payment_status,'deposit_paid'); assert.equal(o.deposit_status,'approved');
  const n=PUSH.find(p=>p.kind==='new'); assert.match(n.bodyExtra,/ديبوزت 500/); assert.match(n.bodyExtra,/المتبقي كاش 1100/);
});

test('expiry: unpaid online orders are cancelled after the window (stamped payment_expired); fresh and paid ones are untouched',async()=>{
  reset(); const old=new Date(Date.now()-40*60000).toISOString(), fresh=new Date().toISOString();
  DB.orders=[{id:'o-old',order_status:'awaiting_payment',created_at:old},{id:'o-new',order_status:'awaiting_payment',created_at:fresh},{id:'o-paid',order_status:'new',payment_status:'confirmed',created_at:old}];
  const n=await K.expireUnpaid(); assert.equal(n,1);
  const by=id=>DB.orders.find(o=>o.id===id);
  assert.equal(by('o-old').order_status,'cancelled'); assert.equal(by('o-old').payment_status,'expired'); assert.equal(by('o-old').cancelled_by,'payment_expired');
  assert.equal(by('o-new').order_status,'awaiting_payment'); assert.equal(by('o-paid').order_status,'new');
});
