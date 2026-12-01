-- A contact number (WhatsApp) per brand. It is shown at the foot of every poster and used as the call to action in captions.
alter table public.brand_profiles
  add column if not exists whatsapp_number text not null default '';

-- Which voice-over voice the brand's videos use. Empty = the app-wide default voice.
alter table public.brand_profiles
  add column if not exists voice_style text not null default '';

notify pgrst, 'reload schema';
