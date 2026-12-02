-- Tracked links, Brand Strength snapshots and anonymous industry patterns.

-- One row per real human tap on a tracked website or WhatsApp link in a post caption.
create table if not exists public.link_clicks (
  id bigserial primary key,
  item_id uuid not null,
  brand_id uuid,
  user_id uuid,
  kind text not null check (kind in ('site', 'whatsapp')),
  created_at timestamptz not null default now()
);
create index if not exists link_clicks_item_idx on public.link_clicks (item_id);
create index if not exists link_clicks_brand_day_idx on public.link_clicks (brand_id, created_at desc);
alter table public.link_clicks enable row level security;
drop policy if exists "owner reads own link clicks" on public.link_clicks;
create policy "owner reads own link clicks" on public.link_clicks for select using (auth.uid() = user_id);

-- Brand Strength: one score per brand per day (the first one is the baseline).
create table if not exists public.brand_strength_snapshots (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brand_profiles(id) on delete cascade,
  user_id uuid not null,
  snapshot_date date not null,
  score integer not null,
  components jsonb not null default '{}'::jsonb,
  is_baseline boolean not null default false,
  created_at timestamptz not null default now(),
  unique (brand_id, snapshot_date)
);
create index if not exists brand_strength_brand_idx on public.brand_strength_snapshots (brand_id, snapshot_date desc);
alter table public.brand_strength_snapshots enable row level security;
drop policy if exists "owner reads own strength" on public.brand_strength_snapshots;
create policy "owner reads own strength" on public.brand_strength_snapshots for select using (auth.uid() = user_id);

-- Anonymous patterns per industry and content type (no brand ids, no text). Server-only.
create table if not exists public.industry_patterns (
  industry text not null,
  content_type text not null,
  pieces integer not null,
  brands integer not null,
  avg_outcome numeric not null,
  best_hour integer,
  updated_at timestamptz not null default now(),
  primary key (industry, content_type)
);
alter table public.industry_patterns enable row level security;
