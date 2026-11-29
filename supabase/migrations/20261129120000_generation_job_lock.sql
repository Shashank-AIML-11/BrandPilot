-- Stops two runners from generating the same job at once (which wrote every card twice and
-- spent the credits twice). A runner takes the job for a few minutes while it works.
alter table public.content_generation_jobs add column if not exists locked_until timestamptz;
