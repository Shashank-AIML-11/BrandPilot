-- Past performance imported from connected channels (before the brand joined LOVIZA), import status, and a lead / sales log.
-- Additive only.
CREATE TABLE IF NOT EXISTS public.imported_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL REFERENCES public.brand_profiles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel text NOT NULL,
  external_id text NOT NULL,
  posted_at timestamptz NOT NULL,
  text_excerpt text,
  media_type text,
  permalink text,
  impressions integer,
  clicks integer,
  engagements integer,
  measured_at timestamptz,
  raw jsonb,
  imported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, channel, external_id)
);
CREATE INDEX IF NOT EXISTS imported_posts_brand_idx ON public.imported_posts (brand_id, posted_at DESC);
ALTER TABLE public.imported_posts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own imported posts" ON public.imported_posts;
CREATE POLICY "Users read own imported posts" ON public.imported_posts FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.history_imports (
  brand_id uuid NOT NULL REFERENCES public.brand_profiles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  posts integer NOT NULL DEFAULT 0,
  note text,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, channel)
);
ALTER TABLE public.history_imports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own history imports" ON public.history_imports;
CREATE POLICY "Users read own history imports" ON public.history_imports FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.brand_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id uuid NOT NULL REFERENCES public.brand_profiles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content_item_id uuid REFERENCES public.content_items(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'new',
  value_inr numeric,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS brand_leads_brand_idx ON public.brand_leads (brand_id, created_at DESC);
ALTER TABLE public.brand_leads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage own leads" ON public.brand_leads;
CREATE POLICY "Users manage own leads" ON public.brand_leads FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
