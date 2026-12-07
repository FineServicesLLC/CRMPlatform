-- Integrations: the owner's own mailbox and calendar (Google or Microsoft),
-- and AI assistants for workflow steps.

-- AI steps are a paid feature. Billing comes later; until then the plan is
-- set by hand. Businesses that exist today are founding accounts.
alter table public.locations
  add column plan text not null default 'free' check (plan in ('free', 'pro'));
update public.locations set plan = 'pro';

-- An admin may edit their business, but never its plan: only the system
-- (billing, later) changes that.
create function public.keep_location_plan()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and new.plan is distinct from old.plan then
    new.plan := old.plan;
  end if;
  return new;
end $$;

create trigger locations_keep_plan before update on public.locations
  for each row execute function public.keep_location_plan();

-- One mailbox per business: emails leave from it, and appointments are
-- copied to its calendar. Holds a token that can act as that mailbox, so
-- signed-in users get no direct access at all.
create table public.mailbox_connections (
  location_id    uuid primary key references public.locations (id) on delete cascade,
  provider       text not null check (provider in ('google', 'microsoft')),
  email          text not null,
  refresh_token  text not null,
  calendar_sync  boolean not null default true,
  connected_by   uuid references public.users (id) on delete set null,
  date_added     timestamptz not null default now(),
  date_updated   timestamptz not null default now()
);

create trigger mailbox_connections_touch before update on public.mailbox_connections
  for each row execute function public.set_date_updated();

alter table public.mailbox_connections enable row level security;
revoke all on public.mailbox_connections from anon, authenticated;

-- The business's own key for an AI service. Same rule: no direct access.
create table public.ai_connections (
  location_id   uuid not null references public.locations (id) on delete cascade,
  provider      text not null check (provider in ('claude', 'chatgpt')),
  api_key       text not null,
  model         text not null,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now(),
  primary key (location_id, provider)
);

create trigger ai_connections_touch before update on public.ai_connections
  for each row execute function public.set_date_updated();

alter table public.ai_connections enable row level security;
revoke all on public.ai_connections from anon, authenticated;

-- Where an appointment's copy lives in the connected calendar.
alter table public.appointments
  add column external_provider text check (external_provider in ('google', 'microsoft')),
  add column external_event_id text;

-- A new kind of workflow step: have an AI write the message.
alter table public.workflow_steps drop constraint workflow_steps_action_type_check;
alter table public.workflow_steps add constraint workflow_steps_action_type_check
  check (action_type in (
    'wait', 'add_tag', 'remove_tag', 'create_task', 'add_note',
    'move_stage', 'set_status', 'send_sms', 'send_email', 'ai_message'));
