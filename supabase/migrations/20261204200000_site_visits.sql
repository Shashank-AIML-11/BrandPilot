-- First-party, cookie-free visit tracking for loviza.click (landing) and app.loviza.click (app).
-- One row per page view; seconds is the time the page was in view. No IP address is stored.
create table if not exists public.site_visits (
  id uuid primary key,
  site text not null check (site in ('landing', 'app')),
  visitor_id text not null,
  session_id text not null,
  path text not null default '/',
  referrer text,
  device text,
  seconds integer not null default 0,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists site_visits_site_started_idx on public.site_visits (site, started_at desc);
create index if not exists site_visits_visitor_idx on public.site_visits (visitor_id, started_at desc);

alter table public.site_visits enable row level security;
-- No policies: written and read only by the server (service role), and shown to admins only.
