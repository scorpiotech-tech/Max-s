-- الأوردر اللي بيترجّع من الأرشيف للتوزيع: علامة تمنع التحويل التلقائي وإشعار العميل
alter table orders add column if not exists restored_at timestamptz;
