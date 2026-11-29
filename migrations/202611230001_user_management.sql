-- Eduvia Admin User Management: account status + admin profile access.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_account_status_check' AND conrelid = 'public.profiles'::regclass) THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_account_status_check CHECK (account_status IN ('active','suspended','pending','archived'));
  END IF;
END $$;

DROP POLICY IF EXISTS "Eduvia admins can read all profiles" ON public.profiles;
CREATE POLICY "Eduvia admins can read all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Eduvia admins can update profiles" ON public.profiles;
CREATE POLICY "Eduvia admins can update profiles"
  ON public.profiles FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT SELECT, UPDATE ON public.profiles TO authenticated;
