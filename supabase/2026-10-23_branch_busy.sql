-- مشغول الآن / متاح الآن: حالة لكل فرع يقفلها الموظف يدويًا (منفصلة عن إغلاق الفرع من الأدمن)
alter table branches add column if not exists busy boolean not null default false;
alter table branches add column if not exists busy_at timestamptz;
