-- شغّل ده في Supabase SQL Editor (آمن لو اتشغّل أكتر من مرة).
-- حد أقصى لمدة الشيفت + وقت سماح، وبعده الشيفت بيتقفل تلقائي.
create table if not exists shift_config (
  id            int primary key default 1 check (id = 1),
  max_hours     int not null default 9  check (max_hours between 0 and 24),   -- 0 = من غير قفل تلقائي
  grace_minutes int not null default 30 check (grace_minutes between 0 and 240)
);
insert into shift_config (id, max_hours, grace_minutes) values (1, 9, 30) on conflict (id) do nothing;
alter table shift_config enable row level security;
alter table shifts add column if not exists auto_closed boolean not null default false;
