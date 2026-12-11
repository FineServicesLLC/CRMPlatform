-- A lead form's questions and choices, entered on the settings screen. Meta
-- sends a multiple-choice answer as the choice's key ("o2" is the third
-- choice). When Meta will not share the form itself, the choices saved here
-- turn those keys back into words.
create table public.facebook_forms (
  location_id  uuid not null references public.locations (id) on delete cascade,
  form_id      text not null check (form_id ~ '^[0-9]{1,30}$'),
  questions    jsonb not null default '[]',
  date_updated timestamptz not null default now(),
  primary key (location_id, form_id)
);

alter table public.facebook_forms enable row level security;

-- No policies on purpose: the app reads and writes it as the system after
-- checking for an admin, like the rest of the Facebook tables.
revoke all on public.facebook_forms from anon, authenticated;
