-- The business's own Meta app, used for the "Connect with Facebook" button.
-- Holds the app's secret and, for a moment during connecting, the tokens of
-- the Pages to choose from, so signed-in users get no direct access at all.
create table public.facebook_apps (
  location_id    uuid primary key references public.locations (id) on delete cascade,
  app_id         text not null check (app_id ~ '^[0-9]{5,30}$'),
  app_secret     text not null,
  -- A Facebook Login for Business configuration, when the app uses one.
  config_id      text check (config_id is null or config_id ~ '^[0-9]{5,30}$'),
  -- [{id, name, token}] while the person picks which Page to connect.
  pending_pages  jsonb not null default '[]',
  date_added     timestamptz not null default now(),
  date_updated   timestamptz not null default now()
);

create trigger facebook_apps_touch before update on public.facebook_apps
  for each row execute function public.set_date_updated();

alter table public.facebook_apps enable row level security;

-- No policies on purpose: nothing for signed-in users or visitors.
revoke all on public.facebook_apps from anon, authenticated;
