-- A free week of content for a lead, granted by an admin by email. One grant per email.
-- When that person signs up and asks to generate, the grant turns into a one-time pass (see generation-entitlements).
create table if not exists public.free_week_grants (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  granted_by uuid,
  note text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  claimed_user_id uuid,
  claimed_at timestamptz
);

create unique index if not exists free_week_grants_email_idx on public.free_week_grants (lower(email));

alter table public.free_week_grants enable row level security;
-- No policies: read and written only by the server (service role).
