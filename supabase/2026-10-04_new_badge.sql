-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- علامة "جديد": المدة العامة بالأيام + تحكم لكل صنف (pin = ثبّتها، hide = أخفيها).
create table if not exists menu_new_config (
  id   int primary key default 1 check (id = 1),
  days int not null default 14 check (days between 0 and 365)
);
insert into menu_new_config (id, days) values (1, 14) on conflict (id) do nothing;
alter table menu_new_config enable row level security;

create table if not exists menu_new_overrides (
  item_id    text primary key references menu_items(id) on delete cascade,
  mode       text not null check (mode in ('pin','hide')),
  updated_at timestamptz not null default now()
);
alter table menu_new_overrides enable row level security;
