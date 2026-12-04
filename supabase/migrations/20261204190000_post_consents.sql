-- Legal record: the owner agreed to post content that had NOT been reviewed.
-- Append-only (no updates or deletes), one row per consent, with a snapshot of the cards at that moment.
create table if not exists public.post_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  user_email text,
  brand_id uuid,
  consent_type text not null default 'post_without_review',
  consent_text text not null,
  items jsonb not null default '[]'::jsonb,
  item_count integer not null default 0,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists post_consents_user_idx on public.post_consents (user_id, created_at desc);
create index if not exists post_consents_brand_idx on public.post_consents (brand_id, created_at desc);

alter table public.post_consents enable row level security;

drop policy if exists "Users read own post consents" on public.post_consents;
create policy "Users read own post consents" on public.post_consents
  for select to authenticated using (user_id = auth.uid());
-- No insert/update/delete policies: rows are written only by the server (service role).

create or replace function public.post_consents_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'post_consents is append-only';
end;
$$;

drop trigger if exists t_post_consents_append_only on public.post_consents;
create trigger t_post_consents_append_only
  before update or delete on public.post_consents
  for each row execute function public.post_consents_append_only();

revoke execute on function public.post_consents_append_only() from public, anon, authenticated;
