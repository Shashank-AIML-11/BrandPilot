-- Brand Growth Plan: one stored plan per brand (assessment, positioning, funnel, weekly campaign themes and topics).
-- Built automatically by the Brand Brain; never shown for approval. Additive only.
CREATE TABLE IF NOT EXISTS public.brand_growth_plans (
  brand_id uuid PRIMARY KEY REFERENCES public.brand_profiles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assessment jsonb NOT NULL DEFAULT '{}'::jsonb,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_updated_at timestamptz,
  built_on date NOT NULL DEFAULT current_date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.brand_growth_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own growth plans" ON public.brand_growth_plans;
CREATE POLICY "Users read own growth plans" ON public.brand_growth_plans
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
