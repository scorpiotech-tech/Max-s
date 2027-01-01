-- موظفو الفرع (مرحلة 1): حسابات لناس شغالين جوه الفرع نفسه، بتدخل بـ (الفرع + الاسم + الباسورد) وبتشوف فرعها بس.
-- الإدارة هي اللي تضيفهم (الشاشة جاية في المرحلة 2). منفصلين عن جدول staff (موظفي المقر) عشان ما يتخلطوش.
-- شغّل الملف ده مرة واحدة في Supabase > SQL Editor. آمن لو اتشغّل أكتر من مرة، ومبيمسحش ولا بيغيّر أي حاجة موجودة.

create table if not exists branch_staff (
  id            uuid primary key default gen_random_uuid(),
  branch_id     text not null references branches(id) on delete cascade,
  name          text not null,
  code_hash     text,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

-- نفس الاسم مايتكررش جوه نفس الفرع (من غير حساسية لحروف إنجليزي كابيتال/سمول)
create unique index if not exists uq_branch_staff_name on branch_staff (branch_id, lower(name));
create index if not exists idx_branch_staff_branch on branch_staff (branch_id) where active;

-- الدخول والقراءة من السيرفر بس (service role)، زي باقي جداول الحسابات
alter table branch_staff enable row level security;
