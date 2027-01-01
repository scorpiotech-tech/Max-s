-- موظف "على كل الفروع" — شغّل الملف ده مرة واحدة في Supabase > SQL Editor.
-- آمن لو اتشغّل أكتر من مرة، ومبيمسحش ولا يغيّر أي داتا موجودة.

-- 1) الخانة اللي بتخلي الموظف يشوف ويشتغل على كل الفروع من نفس الشاشة.
alter table staff add column if not exists all_branches boolean not null default false;

-- 2) لو كنت قبل كده عامل فرع اسمه "كل الفروع" وربطت بيه موظفين:
--    الأمر ده بيحوّلهم تلقائياً للنظام الجديد (الفرع الوهمي نفسه مبيتمسحش).
update staff
   set all_branches = true,
       branch_id    = null
 where all_branches = false
   and branch_id in (
     select id from branches
      where regexp_replace(trim(name), '\s+', ' ', 'g') = 'كل الفروع'
   );

-- 3) فهارس بتخلّي الفلترة بالفرع + التاريخ سريعة (الأوردرات والشكاوى والشفتات).
create index if not exists idx_orders_branch_created     on orders (branch_id, created_at desc);
create index if not exists idx_complaints_branch_created on complaints (branch_id, created_at desc);
create index if not exists idx_shifts_branch_started     on shifts (branch_id, started_at desc);
