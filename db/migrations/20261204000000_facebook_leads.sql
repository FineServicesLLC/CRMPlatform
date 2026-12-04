-- Facebook (Meta) lead ads. New leads arrive on a webhook, are stored here
-- first, then turned into a contact and an opportunity.

-- One connected Facebook Page per business. Holds the Page's access token and
-- the Meta app's secret, so signed-in users get no direct access at all: the
-- app reads it only from its own system code, after checking for an admin.
create table public.facebook_connections (
  id                 uuid primary key default gen_random_uuid(),
  location_id        uuid not null unique references public.locations (id) on delete cascade,
  page_id            text not null unique check (page_id ~ '^[0-9]{3,30}$'),
  page_name          text,
  page_access_token  text not null,
  app_secret         text not null,
  -- Where a new lead's opportunity is placed. Null means contact only.
  pipeline_id        uuid references public.pipelines (id) on delete set null,
  pipeline_stage_id  uuid references public.pipeline_stages (id) on delete set null,
  enabled            boolean not null default true,
  date_added         timestamptz not null default now(),
  date_updated       timestamptz not null default now()
);

-- Every lead notice received, kept even when processing fails so nothing is
-- lost and a failed one can be tried again.
create table public.facebook_leads (
  id              uuid primary key default gen_random_uuid(),
  location_id     uuid not null references public.locations (id) on delete cascade,
  leadgen_id      text not null unique,
  page_id         text not null,
  form_id         text,
  ad_id           text,
  -- received: stored, not yet processed. imported: contact made or matched.
  -- failed: could not be fetched or saved; see error.
  status          text not null default 'received' check (status in ('received', 'imported', 'failed')),
  error           text,
  attempts        integer not null default 0,
  details         jsonb,
  contact_id      uuid references public.contacts (id) on delete set null,
  opportunity_id  uuid references public.opportunities (id) on delete set null,
  lead_created_at timestamptz,
  received_at     timestamptz not null default now(),
  processed_at    timestamptz
);

create index facebook_leads_location_idx on public.facebook_leads (location_id, received_at desc);
create index facebook_leads_pending_idx on public.facebook_leads (status) where status <> 'imported';

alter table public.facebook_connections enable row level security;
alter table public.facebook_leads enable row level security;

-- No policies on purpose: nothing for signed-in users or visitors.
revoke all on public.facebook_connections, public.facebook_leads from anon, authenticated;
