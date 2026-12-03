-- Reviewing a card also reviews its weekly repeats, whichever way the review happens.
-- Run on STAGING first (already applied there), then production.
CREATE OR REPLACE FUNCTION public.propagate_review_to_repeats() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reviewed_at IS NOT NULL AND OLD.reviewed_at IS NULL THEN
    UPDATE public.content_items SET reviewed_at = NEW.reviewed_at
    WHERE repeat_of = NEW.id AND reviewed_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS t_propagate_review_to_repeats ON public.content_items;
CREATE TRIGGER t_propagate_review_to_repeats
  AFTER UPDATE OF reviewed_at ON public.content_items
  FOR EACH ROW WHEN (NEW.repeat_of IS NULL)
  EXECUTE FUNCTION public.propagate_review_to_repeats();

UPDATE public.content_items c SET reviewed_at = o.reviewed_at
FROM public.content_items o
WHERE c.repeat_of = o.id AND o.reviewed_at IS NOT NULL AND c.reviewed_at IS NULL;
