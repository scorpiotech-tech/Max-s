-- رسائل الفرع للعميل: الموظف/الكول سنتر يبعت رسالة حرة على الأوردر، والعميل يشوفها في صفحة التتبع.
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد.
create table if not exists branch_messages (
  id          bigserial primary key,
  order_id    uuid not null references orders(id) on delete cascade,
  branch_id   text references branches(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  sender_kind text not null default 'staff' check (sender_kind in ('staff','callcenter')),
  sender_name text,
  text        text not null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz                                   -- أول مرة العميل فتح الرسالة
);
create index if not exists idx_branch_messages_order on branch_messages(order_id, created_at);
alter table branch_messages enable row level security;
