-- Admin can suspend a subscriber (Admin Portal > Subscribers > Disable) and re-enable them later.
-- Only the server (service role) can change these columns. Safe to re-run.
alter table public.profiles add column if not exists disabled_at timestamptz;
alter table public.profiles add column if not exists disabled_by uuid;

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
      new.disabled_at := null;
      new.disabled_by := null;
    else
      new.approved_at := old.approved_at;
      new.approved_by := old.approved_by;
      new.disabled_at := old.disabled_at;
      new.disabled_by := old.disabled_by;
    end if;
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
