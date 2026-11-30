-- Autopost posting slot: the time of day (India time) a user's content goes out.
-- Six slots, four hours apart. Default 08:00 for everyone, including existing users.
alter table public.profiles
  add column if not exists autopost_slot text not null default '08:00';

alter table public.profiles
  drop constraint if exists profiles_autopost_slot_check;

alter table public.profiles
  add constraint profiles_autopost_slot_check
  check (autopost_slot in ('00:00', '04:00', '08:00', '12:00', '16:00', '20:00'));
