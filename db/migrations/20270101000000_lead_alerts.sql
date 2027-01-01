-- Who to tell, and how, the moment a new Facebook lead lands. These go to the
-- business itself, never to the lead. One row per business; no row means no
-- alerts. The app reads and writes it as the system after checking for an admin.
create table public.lead_alerts (
  location_id   uuid primary key references public.locations (id) on delete cascade,
  phone         text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  email         text check (email is null or email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  -- The outcome of the latest alert, shown in Settings so a broken channel is noticed.
  last_sent_at  timestamptz,
  last_error    text,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now(),
  check (phone is not null or email is not null)
);

create trigger lead_alerts_touch before update on public.lead_alerts
  for each row execute function public.set_date_updated();

alter table public.lead_alerts enable row level security;

-- No policies on purpose: nothing for signed-in users or visitors.
revoke all on public.lead_alerts from anon, authenticated;

-- Each lead is alerted once. A claim stops two requests alerting it together,
-- and a failed alert is tried again a few times.
alter table public.facebook_leads
  add column alerted_at       timestamptz,
  add column alert_claimed_at timestamptz,
  add column alert_attempts   integer not null default 0;
