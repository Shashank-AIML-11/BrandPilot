-- Security: until now any signed-in user could read EVERY user's profile row (email, plan, flags).
-- A profile is now readable only by its owner and by admins. Server code uses the service role and is unaffected.
-- Safe to re-run. Run on STAGING first, then PRODUCTION.
drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select to authenticated
  using (auth.uid() = id or private.is_admin(auth.uid()));
