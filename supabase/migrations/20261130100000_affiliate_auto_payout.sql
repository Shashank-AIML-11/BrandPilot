-- Automatic affiliate payouts through RazorpayX, and a 10-day hold (was 30) before a commission
-- can be paid out. The manual "mark as paid" step is no longer used by the app.
-- Safe to re-run. Run on STAGING first.

-- 1. More payout states: processing (sent to RazorpayX) and failed.
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.affiliate_payouts'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%requested%paid%rejected%'
  LOOP
    EXECUTE format('ALTER TABLE public.affiliate_payouts DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE public.affiliate_payouts DROP CONSTRAINT IF EXISTS affiliate_payouts_status_check2;
ALTER TABLE public.affiliate_payouts
  ADD CONSTRAINT affiliate_payouts_status_check2
  CHECK (status IN ('requested', 'processing', 'paid', 'rejected', 'failed'));

ALTER TABLE public.affiliate_payouts ADD COLUMN IF NOT EXISTS rzpx_payout_id TEXT;
ALTER TABLE public.affiliate_payouts ADD COLUMN IF NOT EXISTS failure_reason TEXT;
ALTER TABLE public.affiliate_payouts ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE public.affiliate_payout_details ADD COLUMN IF NOT EXISTS rzpx_contact_id TEXT;
ALTER TABLE public.affiliate_payout_details ADD COLUMN IF NOT EXISTS rzpx_fund_account_id TEXT;

-- 2. 10-day hold. Existing commissions that are still waiting get the shorter hold too.
CREATE OR REPLACE FUNCTION public.record_affiliate_commission(p_order_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  o        public.plan_orders%ROWTYPE;
  c        public.referral_codes%ROWTYPE;
  v_ref    UUID;
  v_pct    CONSTANT INTEGER := 20;
  v_comm   INTEGER;
  v_rows   INTEGER;
BEGIN
  SELECT * INTO o FROM public.plan_orders WHERE razorpay_order_id = p_order_id;
  IF NOT FOUND OR o.status <> 'paid' THEN
    RETURN jsonb_build_object('recorded', FALSE, 'reason', 'order not paid');
  END IF;

  SELECT referrer_id INTO v_ref FROM public.referral_attributions WHERE referred_user_id = o.user_id;

  IF v_ref IS NULL AND o.referral_code_id IS NOT NULL THEN
    SELECT * INTO c FROM public.referral_codes WHERE id = o.referral_code_id;
    IF FOUND AND NOT c.created_by_root AND c.created_by <> o.user_id THEN
      INSERT INTO public.referral_attributions (referred_user_id, referrer_id, referral_code_id)
      VALUES (o.user_id, c.created_by, c.id)
      ON CONFLICT (referred_user_id) DO NOTHING;
      v_ref := c.created_by;
    END IF;
  END IF;

  IF v_ref IS NULL OR v_ref = o.user_id THEN
    RETURN jsonb_build_object('recorded', FALSE, 'reason', 'no referrer');
  END IF;

  v_comm := (o.amount_paise * v_pct) / 100;
  IF v_comm <= 0 THEN
    RETURN jsonb_build_object('recorded', FALSE, 'reason', 'amount too small');
  END IF;

  INSERT INTO public.affiliate_commissions
    (referrer_id, referred_user_id, order_id, amount_paise, commission_percent,
     commission_paise, status, available_at)
  VALUES
    (v_ref, o.user_id, o.razorpay_order_id, o.amount_paise, v_pct,
     v_comm, 'approved', COALESCE(o.paid_at, now()) + INTERVAL '10 days')
  ON CONFLICT (order_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  RETURN jsonb_build_object('recorded', v_rows > 0, 'referrer_id', v_ref, 'commission_paise', v_comm);
END;
$$;

UPDATE public.affiliate_commissions
SET available_at = created_at + INTERVAL '10 days'
WHERE status = 'approved' AND payout_id IS NULL AND available_at > created_at + INTERVAL '10 days';

-- 3. Close a payout: 'paid' (money sent) or 'failed' (commissions go back to the affiliate's balance).
--    Idempotent, so a repeated webhook does nothing. A paid payout that is later reversed becomes failed.
CREATE OR REPLACE FUNCTION public.resolve_affiliate_payout(
  p_payout    UUID,
  p_result    TEXT,
  p_reference TEXT,
  p_note      TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p public.affiliate_payouts%ROWTYPE;
BEGIN
  IF p_result NOT IN ('paid', 'failed') THEN
    RAISE EXCEPTION 'Unknown result.';
  END IF;

  SELECT * INTO p FROM public.affiliate_payouts WHERE id = p_payout FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payout not found.';
  END IF;

  IF p_result = 'paid' THEN
    IF p.status IN ('paid', 'failed', 'rejected') THEN
      RETURN jsonb_build_object('payout_id', p_payout, 'status', p.status, 'unchanged', TRUE);
    END IF;
    UPDATE public.affiliate_payouts
    SET status = 'paid', reference = COALESCE(p_reference, reference), note = p_note, settled_at = now()
    WHERE id = p_payout;
    UPDATE public.affiliate_commissions
    SET status = 'paid', paid_at = now()
    WHERE payout_id = p_payout AND status = 'requested';
  ELSE
    IF p.status IN ('failed', 'rejected') THEN
      RETURN jsonb_build_object('payout_id', p_payout, 'status', p.status, 'unchanged', TRUE);
    END IF;
    UPDATE public.affiliate_payouts
    SET status = 'failed', failure_reason = p_note, settled_at = now()
    WHERE id = p_payout;
    UPDATE public.affiliate_commissions
    SET status = 'approved', payout_id = NULL, paid_at = NULL
    WHERE payout_id = p_payout AND status IN ('requested', 'paid');
  END IF;

  RETURN jsonb_build_object('payout_id', p_payout, 'status', p_result);
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_affiliate_payout(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_affiliate_payout(UUID, TEXT, TEXT, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
