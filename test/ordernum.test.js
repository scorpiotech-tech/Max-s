const test=require('node:test'),assert=require('node:assert/strict');
const {nextOrderNumber,orderNumberVariants,orderNumberFilter}=require('../api/_ordernum');
test('first order of the day: normal = 01 (code 0 + 1), scheduled = 001 (code 00 + 1)',()=>{
  assert.equal(nextOrderNumber([],false),'Order 01');
  assert.equal(nextOrderNumber([],true),'Order 001');
});
test('each series counts on its own',()=>{
  const rows=[{order_number:'Order 01'},{order_number:'Order 02'},{order_number:'Order 001',is_scheduled:true},{order_number:'Order 002',is_scheduled:true},{order_number:'Order 003',is_scheduled:true}];
  assert.equal(nextOrderNumber(rows,false),'Order 03');
  assert.equal(nextOrderNumber(rows,true),'Order 004');
});
test('past 100 the code stays in front and the two series still differ: #0100 vs #00100',()=>{
  const n=[],s=[]; for(let i=1;i<=99;i++){n.push({order_number:'Order 0'+i});s.push({order_number:'Order 00'+i,is_scheduled:true});}
  assert.equal(nextOrderNumber(n,false),'Order 0100');
  assert.equal(nextOrderNumber(s,true),'Order 00100');
  assert.equal(nextOrderNumber(n.concat({order_number:'Order 0100'}),false),'Order 0101');
  assert.notEqual(nextOrderNumber(n,false),nextOrderNumber(s,true));
  // never the same text for the same counter value
  for(let i=1;i<=300;i++) assert.notEqual('Order 0'+i,'Order 00'+i);
});
test('old numbers without the code keep counting in their own series',()=>{
  assert.equal(nextOrderNumber([{order_number:'Order 8'}],false),'Order 09');
  assert.equal(nextOrderNumber([{order_number:'Order 8',is_scheduled:true}],true),'Order 009');
  assert.equal(nextOrderNumber([{order_number:'Order 12'},{order_number:'Order 013'}],false),'Order 014');
});
test('lookup: the zeros tell the kind, a plain number finds any spelling',()=>{
  assert.deepEqual(orderNumberVariants('#01'),['Order 01']);
  assert.deepEqual(orderNumberVariants('0100'),['Order 0100']);
  assert.deepEqual(orderNumberVariants('#001'),['Order 001']);
  assert.deepEqual(orderNumberVariants('00100'),['Order 00100']);
  assert.deepEqual(orderNumberVariants('5'),['Order 5','Order 05','Order 005']);
  assert.deepEqual(orderNumberVariants('Order 05'),['Order 05']);
  for(const bad of ['x','0','00','']) assert.deepEqual(orderNumberVariants(bad),[],bad);
  assert.equal(orderNumberFilter('#01'),'order_number=in.(Order%2001)');
});
test('customers see the number only, with a #',()=>{
  const {displayNumber}=require('../api/_ordernum');
  assert.equal(displayNumber('Order 03'),'#03');
  assert.equal(displayNumber('Order 001'),'#001');
  assert.equal(displayNumber('Order 0100'),'#0100');
  assert.equal(displayNumber('Order 7'),'#7');
  assert.equal(displayNumber(''),'');
});
