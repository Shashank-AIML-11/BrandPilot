-- Weekly posting allocation: one card per content type is generated per week, and a card can be
-- posted again on later days of that week. A repeat is a content_items row that points at its
-- original card. The job remembers the first day of its week so repeats land on the right dates.
--
-- Run on the STAGING Supabase project first, test, then on production before promoting to main.

ALTER TABLE public.content_items
  ADD COLUMN IF NOT EXISTS repeat_of uuid REFERENCES public.content_items(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS content_items_repeat_of_idx
  ON public.content_items (repeat_of) WHERE repeat_of IS NOT NULL;

ALTER TABLE public.content_generation_jobs
  ADD COLUMN IF NOT EXISTS week_start date;

NOTIFY pgrst, 'reload schema';
