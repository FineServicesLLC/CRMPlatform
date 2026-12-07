-- Calendars and appointments, in the shape of the reference's calendars and
-- calendar events: a business keeps one or more calendars, and each
-- appointment sits on one calendar for one contact.

create table public.calendars (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.locations (id) on delete cascade,
  ghl_id        text,
  name          text not null check (length(trim(name)) > 0),
  description   text,
  -- How long a new appointment runs unless the person says otherwise.
  slot_minutes  integer not null default 60 check (slot_minutes between 5 and 1440),
  is_active     boolean not null default true,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now(),
  unique (location_id, ghl_id)
);

create table public.appointments (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.locations (id) on delete cascade,
  calendar_id   uuid not null references public.calendars (id) on delete cascade,
  contact_id    uuid not null references public.contacts (id) on delete cascade,
  ghl_id        text,
  title         text not null check (length(trim(title)) > 0),
  notes         text,
  address       text,
  start_time    timestamptz not null,
  end_time      timestamptz not null,
  -- The reference's appointment statuses.
  status        text not null default 'confirmed'
                check (status in ('new', 'confirmed', 'cancelled', 'showed', 'noshow', 'invalid')),
  assigned_to   uuid references public.users (id) on delete set null,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now(),
  unique (location_id, ghl_id),
  check (end_time > start_time)
);

create index appointments_when_idx on public.appointments (location_id, start_time);
create index appointments_contact_idx on public.appointments (contact_id, start_time);

create trigger calendars_touch before update on public.calendars
  for each row execute function public.set_date_updated();
create trigger appointments_touch before update on public.appointments
  for each row execute function public.set_date_updated();

-- An appointment must sit on a calendar of its own business.
create or replace function public.appointments_check()
returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from public.calendars c where c.id = new.calendar_id and c.location_id = new.location_id
  ) then
    raise exception 'appointment does not belong to that calendar' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger appointments_check before insert or update on public.appointments
  for each row execute function public.appointments_check();

create trigger appointments_log after insert or update or delete on public.appointments
  for each row execute function public.log_event('Appointment');

alter table public.calendars enable row level security;
alter table public.appointments enable row level security;

create policy calendars_member_all on public.calendars
  for all to authenticated
  using (public.is_location_member(location_id))
  with check (public.is_location_member(location_id));

-- Appointments follow the contact's visibility.
create policy appointments_member_all on public.appointments
  for all to authenticated
  using (public.is_location_member(location_id) and exists (
    select 1 from public.contacts c where c.id = contact_id and c.location_id = appointments.location_id))
  with check (public.is_location_member(location_id) and exists (
    select 1 from public.contacts c where c.id = contact_id and c.location_id = appointments.location_id));

grant select, insert, update, delete on public.calendars to authenticated;
grant select, insert, update, delete on public.appointments to authenticated;

-- The all-tasks screen sorts by due date across the whole business.
create index if not exists tasks_due_idx on public.tasks (location_id, completed, due_date);

-- Each person picks light or dark for themselves; it follows them to any device.
alter table public.users
  add column theme text not null default 'light' check (theme in ('light', 'dark'));
