-- دخول الموظفين الموحّد: كل الموظفين على كل الفروع (بفلتر الفرع جوه الصفحة).
-- شغّل الملف ده مرة واحدة في Supabase > SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- مبيمسحش حاجة: بيحوّل حسابات الموظفين الحالية بس (الأدمن مش بيتلمس).

alter table staff add column if not exists all_branches boolean not null default false;

update staff
   set all_branches = true,
       branch_id    = null
 where coalesce(role, 'staff') not in ('admin', 'owner')
   and (all_branches = false or branch_id is not null);

-- (اختياري) أعمدة اتضافت في تحديثات 10-21 و10-22 و10-23 — موجودة كمان في schema.sql
alter table orders   add column if not exists restored_at   timestamptz;
alter table orders   add column if not exists status_msg_at timestamptz;
alter table branches add column if not exists busy    boolean not null default false;
alter table branches add column if not exists busy_at timestamptz;
