-- Access approval: on the TEST site a new sign-up cannot use the app until the admin approves it
-- (Admin Portal > Subscribers > "Waiting for approval"). The app only enforces this outside production.
-- Everybody who already has an account is approved now, so nobody is locked out.
-- Safe to re-run. Run on STAGING first; production can get it at release (the check is off there).
alter table public.profiles add column if not exists approved_at timestamptz;
alter table public.profiles add column if not exists approved_by uuid;

update public.profiles set approved_at = coalesce(created_at, now()) where approved_at is null;

-- Users may edit their own profile row, so approval must be protected: only the server (service role) can set it.
create or replace function public.protect_profile_approval()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.approved_at := null;
      new.approved_by := null;
    else
      new.approved_at := old.approved_at;
      new.approved_by := old.approved_by;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists t_profiles_protect_approval on public.profiles;
create trigger t_profiles_protect_approval
  before insert or update on public.profiles
  for each row execute function public.protect_profile_approval();

notify pgrst, 'reload schema';
