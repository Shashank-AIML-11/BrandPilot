-- Trigger functions must not be callable through the public API (/rest/v1/rpc/...).
-- Triggers keep working: they do not need EXECUTE for the calling role.
revoke execute on function public.count_referral_use() from public, anon, authenticated;
revoke execute on function public.default_brand_id() from public, anon, authenticated;
revoke execute on function public.enforce_brand_limit() from public, anon, authenticated;
revoke execute on function public.protect_profile_approval() from public, anon, authenticated;
