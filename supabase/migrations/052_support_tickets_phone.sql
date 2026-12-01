-- 052_support_tickets_phone.sql
-- Destek formu artık iletişim için telefon da istiyor (ad + e-posta + telefon).
-- Idempotent.
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS reporter_phone TEXT;
NOTIFY pgrst, 'reload schema';
