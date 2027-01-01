-- شغّل ده في Supabase SQL Editor قبل رفع النسخة الجديدة (آمن لو اتشغّل أكتر من مرة).
-- إيقاف صنف في فرع معيّن فقط (باقي الفروع شغالة عادي).
create table if not exists branch_item_stops (
  branch_id  text not null references branches(id)   on delete cascade,
  item_id    text not null references menu_items(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (branch_id, item_id)
);
alter table branch_item_stops enable row level security;
