-- Customers who passed the entry gate (name + phone + branch) but never ordered are saved too, so the call center sees them under "العملاء".
-- Safe to run more than once.
alter table customers add column if not exists entry_branch_id text;      -- the branch he picked at the gate the first time
alter table customers add column if not exists source text;              -- 'entry' = registered at the gate, null/'order' = came with an order
alter table customers add column if not exists last_seen_at timestamptz;  -- last time he passed the gate
