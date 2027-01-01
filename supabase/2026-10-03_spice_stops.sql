-- شغّل ده في Supabase SQL Editor قبل رفع النسخة (آمن لو اتشغّل أكتر من مرة).
-- إيقاف نكهة "عادي" أو "حار" لصنف في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_spice_stops (
  branch_id  text not null,                                   -- id الفرع أو '*' = كل الفروع
  item_id    text not null references menu_items(id) on delete cascade,
  spice      text not null check (spice in ('normal','hot')), -- normal = عادي ، hot = حار
  created_at timestamptz not null default now(),
  primary key (branch_id, item_id, spice)
);
alter table branch_spice_stops enable row level security;
