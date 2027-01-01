-- iPhones that asked to be told about new leads by the Pipeline HQ app. The
-- token is the address Apple gives the app on one phone. Tied to the sign-in
-- that turned it on, so signing out stops the alerts on that phone.
create table public.push_devices (
  token         text primary key check (token ~ '^[0-9a-f]{64,200}$'),
  location_id   uuid not null references public.locations (id) on delete cascade,
  user_id       uuid not null references public.users (id) on delete cascade,
  session_id    uuid not null references auth.sessions (id) on delete cascade,
  -- The outcome of the latest alert, shown in Settings.
  last_sent_at  timestamptz,
  last_error    text,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now()
);

create index push_devices_location_idx on public.push_devices (location_id);
create index push_devices_session_idx on public.push_devices (session_id);

create trigger push_devices_touch before update on public.push_devices
  for each row execute function public.set_date_updated();

alter table public.push_devices enable row level security;

-- No policies on purpose: nothing for signed-in users or visitors.
revoke all on public.push_devices from anon, authenticated;
