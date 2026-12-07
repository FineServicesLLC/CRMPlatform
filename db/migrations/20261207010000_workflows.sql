-- Automation: a workflow is one trigger ("when this happens") followed by an
-- ordered list of steps ("then do this"). A run is one contact going through
-- one workflow. Enrolling happens here in the database, off the event log, so
-- nothing that changes a record can forget to start the workflows for it.

create table public.workflows (
  id              uuid primary key default gen_random_uuid(),
  location_id     uuid not null references public.locations (id) on delete cascade,
  name            text not null check (length(trim(name)) > 0),
  status          text not null default 'draft' check (status in ('draft', 'published')),
  trigger_type    text not null check (trigger_type in (
                    'contact_created', 'tag_added', 'opportunity_created', 'stage_changed',
                    'status_changed', 'appointment_booked', 'appointment_status', 'task_completed')),
  trigger_config  jsonb not null default '{}',
  -- Off: a contact goes through once. On: again each time the trigger happens.
  allow_reentry   boolean not null default false,
  date_added      timestamptz not null default now(),
  date_updated    timestamptz not null default now()
);

create table public.workflow_steps (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  workflow_id  uuid not null references public.workflows (id) on delete cascade,
  position     integer not null check (position >= 0),
  action_type  text not null check (action_type in (
                 'wait', 'add_tag', 'remove_tag', 'create_task', 'add_note',
                 'move_stage', 'set_status', 'send_sms', 'send_email')),
  config       jsonb not null default '{}',
  unique (workflow_id, position) deferrable initially deferred
);

create table public.workflow_runs (
  id              uuid primary key default gen_random_uuid(),
  location_id     uuid not null references public.locations (id) on delete cascade,
  workflow_id     uuid not null references public.workflows (id) on delete cascade,
  contact_id      uuid not null references public.contacts (id) on delete cascade,
  opportunity_id  uuid references public.opportunities (id) on delete set null,
  status          text not null default 'waiting' check (status in ('waiting', 'done', 'failed', 'stopped')),
  -- The step to do next, and when.
  next_position   integer not null default 0,
  run_at          timestamptz not null default now(),
  -- What each step did, in order: [{at, step, action, result}].
  log             jsonb not null default '[]',
  last_error      text,
  date_added      timestamptz not null default now(),
  date_updated    timestamptz not null default now()
);

create index workflows_trigger_idx on public.workflows (location_id, trigger_type) where status = 'published';
create index workflow_steps_order_idx on public.workflow_steps (workflow_id, position);
create index workflow_runs_due_idx on public.workflow_runs (run_at) where status = 'waiting';
create index workflow_runs_workflow_idx on public.workflow_runs (workflow_id, date_added desc);
create index workflow_runs_contact_idx on public.workflow_runs (contact_id, workflow_id);

create trigger workflows_touch before update on public.workflows
  for each row execute function public.set_date_updated();
create trigger workflow_runs_touch before update on public.workflow_runs
  for each row execute function public.set_date_updated();

-- A step must belong to a workflow of its own business.
create or replace function public.workflow_steps_check()
returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from public.workflows w where w.id = new.workflow_id and w.location_id = new.location_id
  ) then
    raise exception 'step does not belong to that workflow' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger workflow_steps_check before insert or update on public.workflow_steps
  for each row execute function public.workflow_steps_check();

-- Starts the matching published workflows whenever something is written to
-- the event log. Runs with the owner's rights because the person who caused
-- the event may not be allowed to write runs themselves.
create or replace function public.enroll_in_workflows()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  kind      text;
  contact   uuid;
  opp       uuid;
  row_new   jsonb := new.payload -> 'new';
  row_old   jsonb := new.payload -> 'old';
begin
  if new.type = 'ContactCreate' then
    kind := 'contact_created'; contact := new.object_id;
  elsif new.type = 'ContactTagUpdate' and new.payload ->> 'action' = 'added' then
    kind := 'tag_added'; contact := new.object_id;
  elsif new.type = 'OpportunityCreate' then
    kind := 'opportunity_created'; contact := (row_new ->> 'contact_id')::uuid; opp := new.object_id;
  elsif new.type = 'OpportunityStageUpdate' then
    kind := 'stage_changed'; contact := (row_new ->> 'contact_id')::uuid; opp := new.object_id;
  elsif new.type = 'OpportunityStatusUpdate' then
    kind := 'status_changed'; contact := (row_new ->> 'contact_id')::uuid; opp := new.object_id;
  elsif new.type = 'AppointmentCreate' then
    kind := 'appointment_booked'; contact := (row_new ->> 'contact_id')::uuid;
  elsif new.type = 'AppointmentUpdate' and row_new ->> 'status' is distinct from row_old ->> 'status' then
    kind := 'appointment_status'; contact := (row_new ->> 'contact_id')::uuid;
  elsif new.type = 'TaskComplete' then
    kind := 'task_completed'; contact := (row_new ->> 'contact_id')::uuid;
  end if;
  if kind is null or contact is null then
    return new;
  end if;

  insert into public.workflow_runs (location_id, workflow_id, contact_id, opportunity_id)
  select w.location_id, w.id, contact, opp
    from public.workflows w
   where w.location_id = new.location_id
     and w.status = 'published'
     and w.trigger_type = kind
     -- An empty setting means "any".
     and case kind
           when 'tag_added' then coalesce(w.trigger_config ->> 'tag', '') = ''
             or lower(w.trigger_config ->> 'tag') = lower(new.payload ->> 'tag')
           when 'stage_changed' then coalesce(w.trigger_config ->> 'stage_id', '') = ''
             or w.trigger_config ->> 'stage_id' = row_new ->> 'pipeline_stage_id'
           when 'status_changed' then coalesce(w.trigger_config ->> 'status', '') = ''
             or w.trigger_config ->> 'status' = row_new ->> 'status'
           when 'appointment_status' then coalesce(w.trigger_config ->> 'status', '') = ''
             or w.trigger_config ->> 'status' = row_new ->> 'status'
           else true
         end
     and exists (select 1 from public.contacts c
                  where c.id = contact and c.location_id = w.location_id and c.deleted_at is null)
     -- Never twice at once, and only once ever unless the workflow allows it.
     and not exists (select 1 from public.workflow_runs r
                      where r.workflow_id = w.id and r.contact_id = contact
                        and (r.status = 'waiting' or not w.allow_reentry));
  return new;
end $$;

revoke all on function public.enroll_in_workflows() from public;

create trigger events_enroll after insert on public.events
  for each row execute function public.enroll_in_workflows();

alter table public.workflows enable row level security;
alter table public.workflow_steps enable row level security;
alter table public.workflow_runs enable row level security;

-- Everyone in the business can see the automations; only an admin changes them.
create policy workflows_member_read on public.workflows
  for select to authenticated using (public.is_location_member(location_id));
create policy workflows_admin_write on public.workflows
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

create policy workflow_steps_member_read on public.workflow_steps
  for select to authenticated using (public.is_location_member(location_id));
create policy workflow_steps_admin_write on public.workflow_steps
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

-- Runs follow the contact's visibility. Nobody writes them by hand except an
-- admin stopping one.
create policy workflow_runs_member_read on public.workflow_runs
  for select to authenticated
  using (public.is_location_member(location_id) and exists (
    select 1 from public.contacts c where c.id = contact_id and c.location_id = workflow_runs.location_id));
create policy workflow_runs_admin_stop on public.workflow_runs
  for update to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

grant select, insert, update, delete on public.workflows to authenticated;
grant select, insert, update, delete on public.workflow_steps to authenticated;
grant select on public.workflow_runs to authenticated;
grant update (status) on public.workflow_runs to authenticated;
