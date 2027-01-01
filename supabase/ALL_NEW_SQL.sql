-- ===== 1) Kashier online payment (2026-11-16_kashier.sql) =====
-- Online payment through Kashier (replaces transfer + receipt photo + staff review).
-- Safe to run more than once.
alter table orders add column if not exists pay_kind text;              -- 'online' (whole order paid online) | 'deposit' (part of a cash order paid online)
alter table orders add column if not exists kashier_amount numeric;     -- the amount we asked Kashier to collect (server-computed)
alter table orders add column if not exists kashier_txn_id text;        -- Kashier transaction id
alter table orders add column if not exists kashier_last_status text;   -- last failed attempt status (SUCCESS / FAILURE / PENDING)
alter table orders add column if not exists pay_method text;            -- card | wallet | fawry | ...
alter table orders add column if not exists pay_card_brand text;        -- Visa / Mastercard ...
alter table orders add column if not exists pay_last4 text;             -- last 4 digits of the card (never the full number)
alter table orders add column if not exists paid_amount numeric;        -- what Kashier confirmed
alter table orders add column if not exists paid_at timestamptz;
alter table orders add column if not exists cancel_reason text;
create index if not exists orders_awaiting_payment_idx on orders (created_at) where order_status = 'awaiting_payment';
create index if not exists orders_kashier_txn_idx on orders (kashier_txn_id) where kashier_txn_id is not null;
-- order_status / payment_status are plain text: the new values are
--   order_status   : 'awaiting_payment' (hidden from staff until Kashier confirms)
--   payment_status : 'confirmed' (paid online in full) | 'deposit_paid' (deposit paid online, rest cash) | 'expired' | 'paid_late' | 'amount_mismatch'

-- ===== 2) Customers who entered but never ordered (2026-11-17_entry_customers.sql) =====
-- Customers who passed the entry gate (name + phone + branch) but never ordered are saved too, so the call center sees them under "العملاء".
-- Safe to run more than once.
alter table customers add column if not exists entry_branch_id text;      -- the branch he picked at the gate the first time
alter table customers add column if not exists source text;              -- 'entry' = registered at the gate, null/'order' = came with an order
alter table customers add column if not exists last_seen_at timestamptz;  -- last time he passed the gate
