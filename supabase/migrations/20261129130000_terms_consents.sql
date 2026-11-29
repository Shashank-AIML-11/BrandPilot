-- Permanent, append-only record of every Terms of Service + Privacy Policy acceptance.
-- Written only by the server (it captures the real IP address), never by the browser.
-- Safe to re-run. Run on STAGING first, then PRODUCTION.
create table if not exists public.terms_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email text,
  terms_version text not null,
  terms_url text not null,
  privacy_url text not null,
  consent_text text not null,
  method text not null check (method in ('email_signup', 'email_signin', 'google', 'apple', 'in_app')),
  ticked_at timestamptz,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

-- one record per user per version: accepting twice never creates a second, conflicting record
create unique index if not exists terms_consents_user_version_uniq
  on public.terms_consents (user_id, terms_version);
create index if not exists terms_consents_created_idx on public.terms_consents (created_at desc);

alter table public.terms_consents enable row level security;

drop policy if exists "Users read own terms consents" on public.terms_consents;
create policy "Users read own terms consents"
  on public.terms_consents for select
  using (auth.uid() = user_id);

-- No insert, update or delete policies for users: the server writes the records, nobody edits them.
grant select on public.terms_consents to authenticated;
grant all on public.terms_consents to service_role;
