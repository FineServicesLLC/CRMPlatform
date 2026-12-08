-- AI Agents: named helpers a business sets up once (what the helper is for,
-- the facts it may use) and then asks for a reply draft in a conversation.
-- The agent writes; a person on the team reads it and presses send.

create table public.ai_agents (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  name         text not null check (length(trim(name)) > 0 and length(name) <= 80),
  provider     text not null check (provider in ('claude', 'chatgpt')),
  -- What the agent is for and how it should sound.
  job          text not null check (length(trim(job)) > 0 and length(job) <= 4000),
  -- What it is allowed to state: prices, hours, service area, offers.
  facts        text check (facts is null or length(facts) <= 8000),
  -- The one agent the "Suggest a reply" button in Conversations uses.
  main         boolean not null default false,
  created_by   uuid references public.users (id) on delete set null,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now()
);

create index ai_agents_location_idx on public.ai_agents (location_id, name);
create unique index ai_agents_one_main on public.ai_agents (location_id) where main;

create trigger ai_agents_touch before update on public.ai_agents
  for each row execute function public.set_date_updated();

alter table public.ai_agents enable row level security;

create policy ai_agents_member_read on public.ai_agents
  for select to authenticated using (public.is_location_member(location_id));
create policy ai_agents_admin_insert on public.ai_agents
  for insert to authenticated with check (public.is_location_admin(location_id));
create policy ai_agents_admin_update on public.ai_agents
  for update to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));
create policy ai_agents_admin_delete on public.ai_agents
  for delete to authenticated using (public.is_location_admin(location_id));

grant select, insert, update, delete on public.ai_agents to authenticated;
