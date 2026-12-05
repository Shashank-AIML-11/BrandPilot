-- Coarse location and browser for each visit. Location comes from the hosting provider's request headers
-- (country, region, city, and latitude/longitude rounded to ~11 km). The IP address itself is never stored.
alter table public.site_visits
  add column if not exists country text,
  add column if not exists region text,
  add column if not exists city text,
  add column if not exists lat real,
  add column if not exists lon real,
  add column if not exists browser text,
  add column if not exists os text;

create index if not exists site_visits_country_idx on public.site_visits (country);
