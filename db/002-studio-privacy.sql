-- Run as the table owner on Supabase. Hyperdrive uses the owner role.
BEGIN;
ALTER TABLE public.signage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signage_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signage_records, public.signage_usage FROM PUBLIC, anon, authenticated;
COMMIT;
