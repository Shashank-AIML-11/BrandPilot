-- Per-brand cost tracking: every paid call now records who it was for, how much of it, and the estimated cost.
alter table public.ai_usage add column if not exists brand_id uuid;
alter table public.ai_usage add column if not exists user_id uuid;
alter table public.ai_usage add column if not exists units numeric;
alter table public.ai_usage add column if not exists cost_usd numeric(12,5);
alter table public.ai_usage add column if not exists meta text;
create index if not exists ai_usage_brand_idx on public.ai_usage (brand_id, created_at desc);
