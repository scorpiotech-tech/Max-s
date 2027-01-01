-- (1) طلبات التزويد المنظمة: العميل يختار صنف/عرض أو منطقة جديدة، والموظف يقبل فيتطبق على الأوردر فعلاً.
-- (2) يوم العمل: إنهاء اليوم / بداية يوم عمل (منفصل عن إنهاء الشيفت). بعد إنهاء اليوم الأوردرات المقفولة مينفعش تتعدل ولا تترجع للتوزيع.
-- آمن لو اتشغل أكتر من مرة. شغّله في Supabase قبل ما ترفع الكود الجديد (الكود القديم بيفضل شغال لو لسه متشغلش).

alter table order_requests add column if not exists kind    text not null default 'text';   -- text | items | area
alter table order_requests add column if not exists payload jsonb;                          -- اللي العميل اختاره (أصناف / منطقة)
alter table order_requests add column if not exists preview jsonb;                          -- السعر والإجمالي المحسوبين من السيرفر وقت الطلب

create table if not exists business_days (
  id         uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  started_by text,
  ended_at   timestamptz,
  ended_by   text,
  status     text not null default 'open' check (status in ('open','closed')),
  summary    jsonb
);
create index if not exists idx_business_days_started on business_days(started_at desc);
alter table business_days enable row level security;

alter table orders add column if not exists locked_at       timestamptz;   -- الأوردر اتقفل بإنهاء اليوم
alter table orders add column if not exists business_day_id uuid references business_days(id) on delete set null;
create index if not exists idx_orders_business_day on orders(business_day_id);
