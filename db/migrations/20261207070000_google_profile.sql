-- The business's Google Business Profile, connected by the owner signing in
-- with Google. Only server code reads or writes this table: it holds the
-- lasting sign-in and the last numbers Google handed over.

create table public.google_profiles (
  location_id    uuid primary key references public.locations (id) on delete cascade,
  refresh_token  text not null,
  -- Which profile is shown, e.g. "accounts/123" and "locations/456". Empty
  -- until Google lists the owner's profiles.
  account_name   text check (account_name ~ '^accounts/[A-Za-z0-9_-]{1,60}$'),
  profile_name   text check (profile_name ~ '^locations/[A-Za-z0-9_-]{1,60}$'),
  title          text,
  -- When the owner manages several profiles: [{account, name, title}] to pick from.
  choices        jsonb not null default '[]',
  -- The rating, review count, latest reviews and 30-day activity, as last read.
  snapshot       jsonb,
  fetched_at     timestamptz,
  -- Why the last read failed, in plain words.
  last_error     text,
  connected_by   uuid references public.users (id) on delete set null,
  date_added     timestamptz not null default now(),
  date_updated   timestamptz not null default now()
);

create trigger google_profiles_touch before update on public.google_profiles
  for each row execute function public.set_date_updated();

alter table public.google_profiles enable row level security;
revoke all on public.google_profiles from anon, authenticated;

-- What to look up on Google Maps to show the business's own listing on the
-- Reputation page. Empty means "the business name and town".
alter table public.reputation_settings
  add column google_listing text check (google_listing is null or length(google_listing) <= 200);
