-- Phase 1 core schema: accounts, people, contacts, pipelines, opportunities.
--
-- Column names are the snake_case form of the field names in the reference
-- API specification (reference/openapi/*.json). The mapping is checked by
-- tests/conformance.test.ts. Every business table carries:
--   location_id  the business account the row belongs to
--   ghl_id       the id of the record in the system it was imported from
-- so imports can be re-run without creating duplicates.

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------------------------------------------------------------- helpers

create or replace function public.set_date_updated()
returns trigger language plpgsql as $$
begin
  new.date_updated := now();
  return new;
end $$;

-- ------------------------------------------------------------- locations

create table public.locations (
  id            uuid primary key default gen_random_uuid(),
  ghl_id        text unique,
  company_id    text,
  name          text not null,
  domain        text,
  address       text,
  city          text,
  state         text,
  country       text,
  postal_code   text,
  website       text,
  timezone      text not null default 'America/Chicago',
  first_name    text,
  last_name     text,
  email         citext,
  phone         text,
  logo_url      text,
  business      jsonb not null default '{}',
  social        jsonb not null default '{}',
  -- allowDuplicateContact, allowDuplicateOpportunity,
  -- allowFacebookNameMerge, disableContactTimezone
  settings      jsonb not null default '{}',
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now()
);

-- ------------------------------------------------------------------ users

create table public.users (
  -- Same id as the login record in auth.users.
  id                uuid primary key references auth.users (id) on delete cascade,
  ghl_id            text unique,
  name              text,
  first_name        text,
  last_name         text,
  email             citext not null,
  phone             text,
  extension         text,
  lc_phone          jsonb not null default '{}',
  platform_language text not null default 'en_US',
  deleted           boolean not null default false,
  date_added        timestamptz not null default now(),
  date_updated      timestamptz not null default now()
);

create type public.user_role as enum ('admin', 'user');

-- Which user works in which location, and what they may do there.
create table public.location_users (
  location_id  uuid not null references public.locations (id) on delete cascade,
  user_id      uuid not null references public.users (id) on delete cascade,
  role         public.user_role not null default 'user',
  -- The reference permission switches (contactsEnabled, assignedDataOnly, ...).
  permissions  jsonb not null default '{}',
  scopes       text[] not null default '{}',
  date_added   timestamptz not null default now(),
  primary key (location_id, user_id)
);

create or replace function public.is_location_member(loc uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.location_users lu
    where lu.location_id = loc and lu.user_id = auth.uid()
  )
$$;

create or replace function public.is_location_admin(loc uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.location_users lu
    where lu.location_id = loc and lu.user_id = auth.uid() and lu.role = 'admin'
  )
$$;

-- True when the signed-in user may only see records assigned to them.
create or replace function public.assigned_data_only(loc uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select lu.role <> 'admin' and coalesce((lu.permissions ->> 'assignedDataOnly')::boolean, false)
    from public.location_users lu
    where lu.location_id = loc and lu.user_id = auth.uid()
  ), true)
$$;

-- --------------------------------------------------------------- contacts

create table public.contacts (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.locations (id) on delete cascade,
  ghl_id        text,
  first_name    text,
  last_name     text,
  name          text generated always as (
                  nullif(btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '')
                ) stored,
  email         citext,
  -- E.164, for example +13125550100. Enforced so texts and calls match.
  phone         text check (phone is null or phone ~ '^\+[1-9][0-9]{6,14}$'),
  company_name  text,
  business_id   text,
  type          text not null default 'lead',
  source        text,
  assigned_to   uuid references public.users (id) on delete set null,
  address1      text,
  city          text,
  state         text,
  country       text,
  postal_code   text,
  website       text,
  timezone      text,
  date_of_birth date,
  dnd           boolean not null default false,
  -- Per channel: Call, Email, SMS, WhatsApp, GMB, FB -> {status, message, code}
  dnd_settings  jsonb not null default '{}',
  keyword       text,
  visitor_id    text,
  attachments   jsonb not null default '[]',
  last_activity timestamptz,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now(),
  deleted_at    timestamptz,
  unique (location_id, ghl_id)
);

create index contacts_location_idx on public.contacts (location_id) where deleted_at is null;
create index contacts_email_idx on public.contacts (location_id, email);
create index contacts_phone_idx on public.contacts (location_id, phone);
create index contacts_assigned_idx on public.contacts (location_id, assigned_to);

-- First and latest ad source for a contact (attributionSource,
-- lastAttributionSource in the reference).
create table public.contact_attributions (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  kind         text not null check (kind in ('first', 'last')),
  url          text,
  campaign     text,
  campaign_id  text,
  utm_source   text,
  utm_medium   text,
  utm_content  text,
  referrer     text,
  fbclid       text,
  gclid        text,
  msclikid     text,
  dclid        text,
  fbc          text,
  fbp          text,
  fb_event_id  text,
  user_agent   text,
  ip           inet,
  medium       text,
  medium_id    text,
  date_added   timestamptz not null default now(),
  unique (contact_id, kind)
);

-- ------------------------------------------------------------------- tags

create table public.tags (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  ghl_id       text,
  name         citext not null,
  date_added   timestamptz not null default now(),
  unique (location_id, name),
  unique (location_id, ghl_id)
);

create table public.contact_tags (
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  tag_id       uuid not null references public.tags (id) on delete cascade,
  location_id  uuid not null references public.locations (id) on delete cascade,
  date_added   timestamptz not null default now(),
  primary key (contact_id, tag_id)
);

-- ---------------------------------------------------------- custom fields

create type public.custom_field_data_type as enum (
  'TEXT', 'LARGE_TEXT', 'NUMERICAL', 'PHONE', 'MONETORY', 'CHECKBOX',
  'SINGLE_OPTIONS', 'MULTIPLE_OPTIONS', 'DATE', 'TEXTBOX_LIST',
  'FILE_UPLOAD', 'RADIO', 'EMAIL'
);

create table public.custom_fields (
  id                  uuid primary key default gen_random_uuid(),
  location_id         uuid not null references public.locations (id) on delete cascade,
  ghl_id              text,
  -- 'contact' or 'opportunity'
  object_key          text not null default 'contact',
  -- Folder this field sits in (another custom_fields row with is_folder).
  parent_id           uuid references public.custom_fields (id) on delete set null,
  is_folder           boolean not null default false,
  name                text not null,
  field_key           text not null,
  description         text,
  placeholder         text,
  data_type           public.custom_field_data_type,
  options             jsonb not null default '[]',
  accepted_formats    text[] not null default '{}',
  max_file_limit      integer,
  allow_custom_option boolean not null default false,
  show_in_forms       boolean not null default true,
  position            integer not null default 0,
  date_added          timestamptz not null default now(),
  date_updated        timestamptz not null default now(),
  unique (location_id, field_key),
  unique (location_id, ghl_id),
  check (is_folder or data_type is not null)
);

create table public.contact_custom_field_values (
  contact_id       uuid not null references public.contacts (id) on delete cascade,
  custom_field_id  uuid not null references public.custom_fields (id) on delete cascade,
  location_id      uuid not null references public.locations (id) on delete cascade,
  -- Text, number, array of options or file list, as the field type needs.
  value            jsonb not null,
  date_updated     timestamptz not null default now(),
  primary key (contact_id, custom_field_id)
);

-- Reusable merge values such as the business name or a review link.
create table public.custom_values (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  ghl_id       text,
  name         text not null,
  field_key    text not null,
  value        text,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now(),
  unique (location_id, field_key),
  unique (location_id, ghl_id)
);

-- --------------------------------------------------------- notes and tasks

create table public.notes (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  ghl_id       text,
  user_id      uuid references public.users (id) on delete set null,
  title        text,
  body         text not null,
  color        text,
  pinned       boolean not null default false,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now(),
  unique (location_id, ghl_id)
);

create table public.tasks (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  contact_id   uuid references public.contacts (id) on delete cascade,
  ghl_id       text,
  title        text not null,
  body         text,
  assigned_to  uuid references public.users (id) on delete set null,
  due_date     timestamptz,
  completed    boolean not null default false,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now(),
  unique (location_id, ghl_id)
);

-- -------------------------------------------- pipelines and opportunities

create table public.pipelines (
  id                 uuid primary key default gen_random_uuid(),
  location_id        uuid not null references public.locations (id) on delete cascade,
  ghl_id             text,
  name               text not null,
  show_in_funnel     boolean not null default true,
  show_in_pie_chart  boolean not null default true,
  color_render_mode  text not null default 'dot'
                     check (color_render_mode in ('dot', 'bg-tint', 'none')),
  date_added         timestamptz not null default now(),
  date_updated       timestamptz not null default now(),
  unique (location_id, ghl_id)
);

create table public.pipeline_stages (
  id                 uuid primary key default gen_random_uuid(),
  location_id        uuid not null references public.locations (id) on delete cascade,
  pipeline_id        uuid not null references public.pipelines (id) on delete cascade,
  ghl_id             text,
  name               text not null,
  position           integer not null,
  show_in_funnel     boolean not null default true,
  show_in_pie_chart  boolean not null default true,
  date_added         timestamptz not null default now(),
  date_updated       timestamptz not null default now(),
  unique (pipeline_id, position) deferrable initially deferred,
  unique (location_id, ghl_id)
);

create table public.lost_reasons (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  ghl_id       text,
  name         text not null,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now(),
  unique (location_id, ghl_id)
);

create type public.opportunity_status as enum ('open', 'won', 'lost', 'abandoned');

create table public.opportunities (
  id                     uuid primary key default gen_random_uuid(),
  location_id            uuid not null references public.locations (id) on delete cascade,
  ghl_id                 text,
  name                   text not null,
  contact_id             uuid not null references public.contacts (id) on delete cascade,
  pipeline_id            uuid not null references public.pipelines (id) on delete restrict,
  pipeline_stage_id      uuid not null references public.pipeline_stages (id) on delete restrict,
  status                 public.opportunity_status not null default 'open',
  monetary_value         numeric(14, 2) not null default 0,
  source                 text,
  assigned_to            uuid references public.users (id) on delete set null,
  lost_reason_id         uuid references public.lost_reasons (id) on delete set null,
  followers              uuid[] not null default '{}',
  external_object_id     text,
  last_status_change_at  timestamptz not null default now(),
  last_stage_change_at   timestamptz not null default now(),
  last_action_date       timestamptz,
  created_at             timestamptz not null default now(),
  date_updated           timestamptz not null default now(),
  deleted_at             timestamptz,
  unique (location_id, ghl_id)
);

create index opportunities_board_idx
  on public.opportunities (location_id, pipeline_id, pipeline_stage_id) where deleted_at is null;
create index opportunities_contact_idx on public.opportunities (contact_id);

create table public.opportunity_custom_field_values (
  opportunity_id   uuid not null references public.opportunities (id) on delete cascade,
  custom_field_id  uuid not null references public.custom_fields (id) on delete cascade,
  location_id      uuid not null references public.locations (id) on delete cascade,
  value            jsonb not null,
  date_updated     timestamptz not null default now(),
  primary key (opportunity_id, custom_field_id)
);

-- Stamp stage and status change times, and keep the stage inside its pipeline.
create or replace function public.opportunities_before_write()
returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from public.pipeline_stages s
    where s.id = new.pipeline_stage_id and s.pipeline_id = new.pipeline_id
  ) then
    raise exception 'pipeline stage % does not belong to pipeline %',
      new.pipeline_stage_id, new.pipeline_id using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    if new.pipeline_stage_id is distinct from old.pipeline_stage_id then
      new.last_stage_change_at := now();
    end if;
    if new.status is distinct from old.status then
      new.last_status_change_at := now();
    end if;
    new.date_updated := now();
  end if;
  return new;
end $$;

create trigger opportunities_before_write
  before insert or update on public.opportunities
  for each row execute function public.opportunities_before_write();

-- ----------------------------------------------------------------- events

-- Permanent log of everything that happens. Workflows and reports read it.
-- Types follow the reference webhook events (ContactCreate, ContactTagUpdate,
-- OpportunityStageUpdate, ...).
create table public.events (
  id            bigint generated always as identity primary key,
  location_id   uuid not null references public.locations (id) on delete cascade,
  type          text not null,
  object_table  text not null,
  object_id     uuid,
  actor_id      uuid,
  payload       jsonb not null default '{}',
  occurred_at   timestamptz not null default now()
);

create index events_location_time_idx on public.events (location_id, occurred_at desc);
create index events_object_idx on public.events (object_table, object_id);

create or replace function public.log_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  event_type text := tg_argv[0] || case tg_op
    when 'INSERT' then 'Create' when 'UPDATE' then 'Update' else 'Delete' end;
  body jsonb;
begin
  if tg_op = 'UPDATE' then
    if row_new - 'date_updated' = row_old - 'date_updated' then
      return new;
    end if;
    if tg_table_name = 'opportunities' then
      if row_new ->> 'pipeline_stage_id' is distinct from row_old ->> 'pipeline_stage_id' then
        event_type := 'OpportunityStageUpdate';
      elsif row_new ->> 'status' is distinct from row_old ->> 'status' then
        event_type := 'OpportunityStatusUpdate';
      elsif row_new ->> 'monetary_value' is distinct from row_old ->> 'monetary_value' then
        event_type := 'OpportunityMonetaryValueUpdate';
      elsif row_new ->> 'assigned_to' is distinct from row_old ->> 'assigned_to' then
        event_type := 'OpportunityAssignedToUpdate';
      end if;
    elsif tg_table_name = 'contacts'
      and row_new ->> 'dnd' is distinct from row_old ->> 'dnd' then
      event_type := 'ContactDndUpdate';
    elsif tg_table_name = 'tasks'
      and (row_new ->> 'completed')::boolean and not (row_old ->> 'completed')::boolean then
      event_type := 'TaskComplete';
    end if;
    body := jsonb_build_object('new', row_new, 'old', row_old);
  elsif tg_op = 'INSERT' then
    body := jsonb_build_object('new', row_new);
  else
    body := jsonb_build_object('old', row_old);
  end if;

  insert into public.events (location_id, type, object_table, object_id, actor_id, payload)
  values (
    (coalesce(row_new, row_old) ->> 'location_id')::uuid,
    event_type,
    tg_table_name,
    (coalesce(row_new, row_old) ->> coalesce(tg_argv[1], 'id'))::uuid,
    auth.uid(),
    body
  );
  return coalesce(new, old);
end $$;

create trigger contacts_log after insert or update or delete on public.contacts
  for each row execute function public.log_event('Contact');
create trigger opportunities_log after insert or update or delete on public.opportunities
  for each row execute function public.log_event('Opportunity');
create trigger notes_log after insert or update or delete on public.notes
  for each row execute function public.log_event('Note');
create trigger tasks_log after insert or update or delete on public.tasks
  for each row execute function public.log_event('Task');

-- Tag changes are reported against the contact, as ContactTagUpdate.
create or replace function public.log_contact_tag_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record := coalesce(new, old);
begin
  -- Skip when the contact itself is being removed.
  if tg_op = 'DELETE' and not exists (select 1 from public.contacts c where c.id = r.contact_id) then
    return old;
  end if;
  insert into public.events (location_id, type, object_table, object_id, actor_id, payload)
  values (
    r.location_id, 'ContactTagUpdate', 'contacts', r.contact_id, auth.uid(),
    jsonb_build_object(
      'action', case tg_op when 'INSERT' then 'added' else 'removed' end,
      'tag_id', r.tag_id,
      'tag', (select t.name from public.tags t where t.id = r.tag_id)
    )
  );
  return r;
end $$;

create trigger contact_tags_log after insert or delete on public.contact_tags
  for each row execute function public.log_contact_tag_event();

-- ------------------------------------------------------ date_updated stamps

do $$
declare t text;
begin
  foreach t in array array[
    'locations', 'users', 'contacts', 'custom_fields', 'custom_values', 'notes',
    'tasks', 'pipelines', 'pipeline_stages', 'lost_reasons',
    'contact_custom_field_values', 'opportunity_custom_field_values'
  ] loop
    execute format(
      'create trigger %I before update on public.%I
         for each row execute function public.set_date_updated()', t || '_touch', t);
  end loop;
end $$;

-- -------------------------------------------------------- row level security
--
-- Nobody reads or writes a row unless they belong to its location. Users
-- flagged "assigned data only" see just the contacts and opportunities
-- assigned to them.

alter table public.locations enable row level security;
alter table public.users enable row level security;
alter table public.location_users enable row level security;
alter table public.events enable row level security;

create policy locations_member_read on public.locations
  for select to authenticated using (public.is_location_member(id));
create policy locations_admin_update on public.locations
  for update to authenticated
  using (public.is_location_admin(id)) with check (public.is_location_admin(id));

create policy users_read_colleagues on public.users
  for select to authenticated using (
    id = auth.uid() or exists (
      select 1 from public.location_users lu
      where lu.user_id = users.id and public.is_location_member(lu.location_id)
    )
  );
create policy users_update_self on public.users
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy location_users_read on public.location_users
  for select to authenticated using (public.is_location_member(location_id));
create policy location_users_admin_write on public.location_users
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

create policy events_member_read on public.events
  for select to authenticated using (
    public.is_location_member(location_id) and not public.assigned_data_only(location_id)
  );

do $$
declare t text;
begin
  -- Tables every member of the location may use in full.
  foreach t in array array[
    'tags', 'custom_fields', 'custom_values', 'pipelines', 'pipeline_stages', 'lost_reasons'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (public.is_location_member(location_id))', t || '_member_read', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (public.is_location_admin(location_id))
         with check (public.is_location_admin(location_id))', t || '_admin_write', t);
  end loop;
end $$;

-- Members may create tags while working a contact.
create policy tags_member_insert on public.tags
  for insert to authenticated with check (public.is_location_member(location_id));

alter table public.contacts enable row level security;
create policy contacts_member_all on public.contacts
  for all to authenticated
  using (
    public.is_location_member(location_id)
    and (not public.assigned_data_only(location_id) or assigned_to = auth.uid())
  )
  with check (
    public.is_location_member(location_id)
    and (not public.assigned_data_only(location_id) or assigned_to = auth.uid())
  );

alter table public.opportunities enable row level security;
create policy opportunities_member_all on public.opportunities
  for all to authenticated
  using (
    public.is_location_member(location_id)
    and (not public.assigned_data_only(location_id) or assigned_to = auth.uid())
  )
  with check (
    public.is_location_member(location_id)
    and (not public.assigned_data_only(location_id) or assigned_to = auth.uid())
  );

-- Rows that hang off a contact follow the contact's visibility.
do $$
declare t text;
begin
  foreach t in array array[
    'contact_attributions', 'contact_tags', 'contact_custom_field_values', 'notes', 'tasks'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (public.is_location_member(location_id) and (
           contact_id is null or exists (select 1 from public.contacts c
             where c.id = contact_id and c.location_id = %2$I.location_id)))
         with check (public.is_location_member(location_id) and (
           contact_id is null or exists (select 1 from public.contacts c
             where c.id = contact_id and c.location_id = %2$I.location_id)))',
      t || '_member_all', t);
  end loop;
end $$;

alter table public.opportunity_custom_field_values enable row level security;
create policy opportunity_custom_field_values_member_all
  on public.opportunity_custom_field_values
  for all to authenticated
  using (public.is_location_member(location_id)
    and exists (select 1 from public.opportunities o where o.id = opportunity_id
      and o.location_id = opportunity_custom_field_values.location_id))
  with check (public.is_location_member(location_id)
    and exists (select 1 from public.opportunities o where o.id = opportunity_id
      and o.location_id = opportunity_custom_field_values.location_id));

-- Supabase grants table access to these roles by default; row level security
-- above is what limits it. Signed-out visitors get nothing.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.events from authenticated;
revoke all on all tables in schema public from anon;
