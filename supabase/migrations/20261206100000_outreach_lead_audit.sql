alter table public.outreach_leads
  add column if not exists findings text[] not null default '{}',
  add column if not exists audited_at timestamptz;
