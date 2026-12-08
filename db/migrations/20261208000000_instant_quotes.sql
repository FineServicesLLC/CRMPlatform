-- Instant quotes: a public page where a lead sees their price straight away,
-- picks a package and books their own visit on the calendar. Nobody has to
-- call anyone. One page per business; the public never touches these tables
-- directly, the app reads the page by its link and writes bookings as system
-- work.

create table public.quote_pages (
  id                 uuid primary key default gen_random_uuid(),
  location_id        uuid not null unique references public.locations (id) on delete cascade,
  -- The hard-to-guess part of the page's public link.
  slug               text not null unique check (slug ~ '^[a-z0-9]{8,40}$'),
  is_active          boolean not null default false,
  headline           text not null default 'See your price in 60 seconds',
  intro              text,
  -- [{key, name, low, high, blurb}]: dollars per square foot.
  packages           jsonb not null default '[]',
  -- The least a job costs, in whole dollars. 0 means no minimum.
  minimum_job        integer not null default 0 check (minimum_job >= 0),
  -- What the booked visit is called, e.g. "Free concrete check".
  visit_name         text not null default 'Free estimate',
  -- Where visits are booked. Null means the business's first calendar.
  calendar_id        uuid references public.calendars (id) on delete set null,
  -- Days of the week visits can be booked, 0 = Sunday.
  visit_days         integer[] not null default '{1,2,3,4,5,6}',
  -- First and last start times offered, in minutes after midnight at the business.
  first_start        integer not null default 540 check (first_start between 0 and 1439),
  last_start         integer not null default 960 check (last_start between 0 and 1439),
  visit_minutes      integer not null default 60 check (visit_minutes between 15 and 480),
  -- How soon the earliest visit can be, and how far ahead people can book.
  notice_hours       integer not null default 18 check (notice_hours between 0 and 336),
  days_ahead         integer not null default 14 check (days_ahead between 1 and 90),
  terms              text,
  thanks             text,
  tag                text,
  pipeline_stage_id  uuid references public.pipeline_stages (id) on delete set null,
  date_added         timestamptz not null default now(),
  date_updated       timestamptz not null default now(),
  check (last_start >= first_start)
);

create table public.quote_requests (
  id              uuid primary key default gen_random_uuid(),
  location_id     uuid not null references public.locations (id) on delete cascade,
  contact_id      uuid references public.contacts (id) on delete set null,
  appointment_id  uuid references public.appointments (id) on delete set null,
  room            text not null,
  square_feet     integer not null check (square_feet > 0),
  package         text not null,
  low             integer not null check (low >= 0),
  high            integer not null check (high >= low),
  answers         jsonb not null default '{}',
  -- A one-way fingerprint of the sender's address, only to slow down floods.
  sender_hash     text,
  date_added      timestamptz not null default now()
);

create index quote_requests_location_idx on public.quote_requests (location_id, date_added desc);
create index quote_requests_sender_idx on public.quote_requests (location_id, sender_hash, date_added desc);

create trigger quote_pages_touch before update on public.quote_pages
  for each row execute function public.set_date_updated();

-- A page's calendar and stage must belong to the same business.
create or replace function public.quote_pages_check()
returns trigger language plpgsql as $$
begin
  if new.calendar_id is not null and not exists (
    select 1 from public.calendars c where c.id = new.calendar_id and c.location_id = new.location_id
  ) then
    raise exception 'that calendar belongs to another business' using errcode = '23514';
  end if;
  if new.pipeline_stage_id is not null and not exists (
    select 1 from public.pipeline_stages s where s.id = new.pipeline_stage_id and s.location_id = new.location_id
  ) then
    raise exception 'that stage belongs to another business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger quote_pages_check before insert or update on public.quote_pages
  for each row execute function public.quote_pages_check();

alter table public.quote_pages enable row level security;
alter table public.quote_requests enable row level security;

create policy quote_pages_member_read on public.quote_pages
  for select to authenticated using (public.is_location_member(location_id));
create policy quote_pages_admin_write on public.quote_pages
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

-- Requests are read by the business; they only arrive through the public page.
create policy quote_requests_member_read on public.quote_requests
  for select to authenticated using (public.is_location_member(location_id));

grant select, insert, update, delete on public.quote_pages to authenticated;
grant select on public.quote_requests to authenticated;
