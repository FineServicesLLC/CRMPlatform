-- Marketing: a message written once and sent to many contacts (a campaign).
-- Reputation: asking a customer for a review and seeing who opened the link.

create table public.campaigns (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.locations (id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  channel       text not null check (channel in ('SMS', 'Email')),
  subject       text,
  body          text not null default '',
  -- Who gets it: {"kind": "all"} or {"kind": "tag", "tag": "..."}.
  audience      jsonb not null default '{"kind": "all"}',
  status        text not null default 'draft'
                check (status in ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  -- When sending may start. Set when the campaign leaves draft.
  scheduled_at  timestamptz,
  finished_at   timestamptz,
  created_by    uuid references public.users (id) on delete set null,
  date_added    timestamptz not null default now(),
  date_updated  timestamptz not null default now()
);

-- One row per person a campaign goes to, fixed at the moment it is sent, so
-- the record of who got what never changes afterwards.
create table public.campaign_recipients (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  campaign_id  uuid not null references public.campaigns (id) on delete cascade,
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  result       text,
  handled_at   timestamptz,
  unique (campaign_id, contact_id)
);

create index campaigns_location_idx on public.campaigns (location_id, date_added desc);
create index campaigns_due_idx on public.campaigns (scheduled_at) where status in ('scheduled', 'sending');
create index campaign_recipients_pending_idx on public.campaign_recipients (campaign_id) where status = 'pending';

create trigger campaigns_touch before update on public.campaigns
  for each row execute function public.set_date_updated();

create or replace function public.campaign_recipients_check()
returns trigger language plpgsql as $$
begin
  if not exists (select 1 from public.campaigns c where c.id = new.campaign_id and c.location_id = new.location_id)
     or not exists (select 1 from public.contacts c where c.id = new.contact_id and c.location_id = new.location_id) then
    raise exception 'recipient does not belong to that business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger campaign_recipients_check before insert or update on public.campaign_recipients
  for each row execute function public.campaign_recipients_check();

alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;

create policy campaigns_member_read on public.campaigns
  for select to authenticated using (public.is_location_member(location_id));
create policy campaigns_admin_write on public.campaigns
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

-- The list of who got a campaign is read by the business and written only by
-- the app as it sends.
create policy campaign_recipients_member_read on public.campaign_recipients
  for select to authenticated using (public.is_location_member(location_id));

grant select, insert, update, delete on public.campaigns to authenticated;
grant select on public.campaign_recipients to authenticated;

-- ------------------------------------------------------------- reputation

create table public.reputation_settings (
  location_id    uuid primary key references public.locations (id) on delete cascade,
  -- Where a happy customer leaves the review, e.g. the Google review link.
  review_link    text check (review_link is null or (review_link ~ '^https://[^[:space:]]+$' and length(review_link) <= 1000)),
  sms_body       text,
  email_subject  text,
  email_body     text,
  date_updated   timestamptz not null default now()
);

create table public.review_requests (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  -- The hard-to-guess part of the link in the message, so a tap can be counted.
  slug         text not null unique check (slug ~ '^[a-z0-9]{12,40}$'),
  channel      text not null check (channel in ('SMS', 'Email')),
  status       text not null check (status in ('sent', 'failed')),
  result       text,
  source       text not null default 'app' check (source in ('app', 'workflow')),
  sent_by      uuid references public.users (id) on delete set null,
  clicked_at   timestamptz,
  date_added   timestamptz not null default now()
);

create index review_requests_location_idx on public.review_requests (location_id, date_added desc);
create index review_requests_contact_idx on public.review_requests (contact_id, date_added desc);

create trigger reputation_settings_touch before update on public.reputation_settings
  for each row execute function public.set_date_updated();

create or replace function public.review_requests_check()
returns trigger language plpgsql as $$
begin
  if not exists (select 1 from public.contacts c where c.id = new.contact_id and c.location_id = new.location_id) then
    raise exception 'review request does not belong to that business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger review_requests_check before insert or update on public.review_requests
  for each row execute function public.review_requests_check();

alter table public.reputation_settings enable row level security;
alter table public.review_requests enable row level security;

create policy reputation_settings_member_read on public.reputation_settings
  for select to authenticated using (public.is_location_member(location_id));
create policy reputation_settings_admin_write on public.reputation_settings
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

-- Requests are read by the business and written only by the app as it sends.
create policy review_requests_member_read on public.review_requests
  for select to authenticated using (public.is_location_member(location_id));

grant select, insert, update, delete on public.reputation_settings to authenticated;
grant select on public.review_requests to authenticated;

-- A workflow step that asks for a review.
alter table public.workflow_steps drop constraint workflow_steps_action_type_check;
alter table public.workflow_steps add constraint workflow_steps_action_type_check
  check (action_type in (
    'wait', 'add_tag', 'remove_tag', 'create_task', 'add_note', 'move_stage', 'set_status',
    'send_sms', 'send_email', 'ai_message', 'review_request'
  ));
