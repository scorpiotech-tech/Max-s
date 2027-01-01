// Item 3: the new SQL files exist, are safe to re-run, and are merged into schema.sql (the only file a new project runs).
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const dir=path.join(__dirname,'..','supabase');
const read=f=>fs.readFileSync(path.join(dir,f),'utf8');
const schema=read('schema.sql');

test('every dated file from 2026-10-16 on is merged into schema.sql, byte for byte',()=>{
  const files=fs.readdirSync(dir).filter(f=>/^2026-10-(1[6-9]|[2-3]\d)_.*\.sql$/.test(f));
  assert.ok(files.length>=4,'order_requests, customer_cancel, deposit, branch_messages');
  for(const f of files){
    assert.ok(schema.includes('-- ---- from '+f+' ----'),f+' header is in schema.sql');
    assert.ok(schema.includes(read(f).trim()),f+' body is in schema.sql');
  }
});

test('deposit columns on orders: amount, reason, approval status, reject reason',()=>{
  const s=read('2026-10-18_deposit.sql');
  for(const c of ['deposit_amount','deposit_reason','deposit_status','deposit_reject_reason'])
    assert.match(s,new RegExp('alter table orders add column if not exists '+c+'\\b'),c);
  assert.match(s,/deposit_status text not null default 'none'/);
  assert.match(s,/check \(deposit_status in \('none','pending','approved','rejected'\)\)/);
});

test('branch_messages: linked to the order, deleted with it, RLS on',()=>{
  const s=read('2026-10-19_branch_messages.sql');
  assert.match(s,/create table if not exists branch_messages/);
  assert.match(s,/order_id\s+uuid not null references orders\(id\) on delete cascade/);
  assert.match(s,/alter table branch_messages enable row level security/);
  assert.match(s,/create index if not exists idx_branch_messages_order/);
});

test('all new SQL is re-runnable (no bare create / alter / drop)',()=>{
  for(const f of ['2026-10-18_deposit.sql','2026-10-19_branch_messages.sql']){
    const code=read(f).split('\n').filter(l=>!l.trim().startsWith('--')).join('\n');
    assert.ok(!/\bdrop\b/i.test(code),f+' drops nothing');
    for(const m of code.matchAll(/create (?:unique )?(table|index)\s+(?!if not exists)/gi))assert.fail(f+': '+m[0]);
    for(const m of code.matchAll(/add column\s+(?!if not exists)/gi))assert.fail(f+': '+m[0]);
  }
});
