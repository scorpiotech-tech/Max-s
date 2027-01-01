-- إلغاء العميل لطلبه (زرار التتبع) + حد الإلغاء اليومي.
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد.
alter table orders add column if not exists cancelled_by text;          -- 'customer' لو العميل لغى بنفسه
alter table orders add column if not exists cancelled_at timestamptz;
create index if not exists idx_orders_customer_cancel on orders(customer_id, cancelled_at) where cancelled_by = 'customer';
