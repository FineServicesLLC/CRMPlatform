-- Read-only keys that let an outside helper (an AI assistant, a report
-- script) read a business's leads and numbers without a browser sign-in.
-- Only a fingerprint of each key is stored, so the table cannot be used to
-- recover a key. A key acts as the admin who made it, through the same row
-- level security as that person, and stops working the moment it is revoked
-- or that person leaves the business.
create table public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.locations (id) on delete cascade,
  created_by    uuid not null references public.users (id) on delete cascade,
  name          text not null check (length(btrim(name)) between 1 and 60),
  -- sha256 of the key, as 64 hex characters.
  key_hash      text not null unique check (key_hash ~ '^[0-9a-f]+$' and length(key_hash) = 64),
  -- The first characters of the key, shown in the list so keys can be told apart.
  key_prefix    text not null,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  date_added    timestamptz not null default now()
);

create index api_keys_location_idx on public.api_keys (location_id, date_added desc);

alter table public.api_keys enable row level security;

-- No policies on purpose: nothing for signed-in users or visitors. The app
-- reads it as the system after checking who is asking.
revoke all on public.api_keys from anon, authenticated;
