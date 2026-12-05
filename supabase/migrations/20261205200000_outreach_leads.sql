-- Admin-only outreach leads found through the Google Places API, with a message draft and a status for each.
create table if not exists public.outreach_leads (
  id uuid primary key default gen_random_uuid(),
  place_id text not null unique,
  name text not null,
  category text,
  address text,
  phone text,
  website text,
  maps_url text,
  rating numeric,
  reviews integer,
  photos integer,
  score integer not null default 0,
  reasons text[] not null default '{}',
  message text not null default '',
  status text not null default 'new' check (status in ('new', 'messaged', 'replied', 'free_week', 'paid', 'skipped')),
  note text not null default '',
  search_query text,
  messaged_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists outreach_leads_status_idx on public.outreach_leads (status, score desc);
create index if not exists outreach_leads_messaged_idx on public.outreach_leads (messaged_at desc);

alter table public.outreach_leads enable row level security;
-- No policies: read and written only by the server (service role) after an admin check.
