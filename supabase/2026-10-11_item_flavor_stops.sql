-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- إيقاف نكهة صنف من المنيو (أي نكهة غير عادي/حار) في فرع معيّن، أو في كل الفروع (branch_id = '*').
create table if not exists branch_flavor_stops (
  branch_id  text not null,                                    -- id الفرع أو '*' = كل الفروع
  flavor_id  text not null references item_flavors(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (branch_id, flavor_id)
);
alter table branch_flavor_stops enable row level security;
