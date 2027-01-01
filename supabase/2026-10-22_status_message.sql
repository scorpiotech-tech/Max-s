-- حالة الطلبات: علامة إن رسالة الحالة اتبعتت للعميل (يدوي أو تلقائي بعد ساعة ونص) فالأوردر يختفي من حالة الطلبات
alter table orders add column if not exists status_msg_at timestamptz;
