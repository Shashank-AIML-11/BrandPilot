-- Pin the search path of our trigger functions so they can never be pointed at a look-alike schema.
do $$
begin
  if to_regprocedure('public.propagate_review_to_repeats()') is not null then
    alter function public.propagate_review_to_repeats() set search_path = public, pg_temp;
  end if;
  if to_regprocedure('public.post_consents_append_only()') is not null then
    alter function public.post_consents_append_only() set search_path = public, pg_temp;
  end if;
end $$;
