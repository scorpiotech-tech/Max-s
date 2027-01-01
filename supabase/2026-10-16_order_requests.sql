-- طلبات تعديل/زيادة العميل على أوردره (شاشة الإشعارات عند الموظف والكول سنتر بتقراها).
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد.
create table if not exists order_requests (
  id          bigserial primary key,
  order_id    uuid not null references orders(id) on delete cascade,
  branch_id   text references branches(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  text        text not null,
  status      text not null default 'new',   -- new | accepted | declined | done
  created_at  timestamptz not null default now(),
  handled_at  timestamptz,
  handled_by  text
);
create index if not exists idx_order_requests_status on order_requests(status, created_at desc);
create index if not exists idx_order_requests_order  on order_requests(order_id);
alter table order_requests enable row level security;
