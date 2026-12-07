-- The business's own texting (Quo) and email (Resend) accounts, used by
-- Conversations and by workflow steps. Holds their keys, so signed-in users
-- get no direct access at all; the app reads it as the system after checking
-- who is asking.
create table public.message_services (
  location_id          uuid primary key references public.locations (id) on delete cascade,
  quo_api_key          text,
  -- [{id, number, name}] the key can text from, while one is being chosen.
  quo_numbers          jsonb not null default '[]',
  quo_phone_number_id  text check (quo_phone_number_id is null or quo_phone_number_id ~ '^PN'),
  quo_phone_number     text,
  quo_webhook_id       text,
  quo_webhook_key      text,
  resend_api_key       text,
  email_from           text,
  email_reply_to       text,
  date_added           timestamptz not null default now(),
  date_updated         timestamptz not null default now()
);

-- An incoming text is matched to its business by the number it was sent to.
create unique index message_services_quo_number_idx
  on public.message_services (quo_phone_number_id) where quo_phone_number_id is not null;

create trigger message_services_touch before update on public.message_services
  for each row execute function public.set_date_updated();

alter table public.message_services enable row level security;

-- No policies on purpose: nothing for signed-in users or visitors.
revoke all on public.message_services from anon, authenticated;
