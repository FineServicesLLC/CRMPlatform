-- Sign-in. The login library (Better Auth) keeps people, their sessions and
-- their hashed passwords in the auth schema. Nothing in this schema is ever
-- readable by the "authenticated" or "anon" roles: only the app's own
-- sign-in code touches it.
--
-- Column names here are the library's own (camelCase), so they are quoted.

alter table auth.users
  add column if not exists name            text not null default '',
  add column if not exists "emailVerified" boolean not null default false,
  add column if not exists image           text,
  add column if not exists "createdAt"     timestamptz not null default current_timestamp,
  add column if not exists "updatedAt"     timestamptz not null default current_timestamp;

alter table auth.users alter column email set not null;

create table auth.sessions (
  id          uuid primary key default gen_random_uuid(),
  "expiresAt" timestamptz not null,
  token       text not null unique,
  "createdAt" timestamptz not null default current_timestamp,
  "updatedAt" timestamptz not null,
  "ipAddress" text,
  "userAgent" text,
  "userId"    uuid not null references auth.users (id) on delete cascade
);
create index "sessions_userId_idx" on auth.sessions ("userId");

create table auth.accounts (
  id                      uuid primary key default gen_random_uuid(),
  "accountId"             text not null,
  "providerId"            text not null,
  "userId"                uuid not null references auth.users (id) on delete cascade,
  "accessToken"           text,
  "refreshToken"          text,
  "idToken"               text,
  "accessTokenExpiresAt"  timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope                   text,
  -- A one-way hash (scrypt). The password itself is never stored.
  password                text,
  "createdAt"             timestamptz not null default current_timestamp,
  "updatedAt"             timestamptz not null
);
create index "accounts_userId_idx" on auth.accounts ("userId");

create table auth.verifications (
  id          uuid primary key default gen_random_uuid(),
  identifier  text not null,
  value       text not null,
  "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default current_timestamp,
  "updatedAt" timestamptz not null default current_timestamp
);
create index "verifications_identifier_idx" on auth.verifications (identifier);

-- Sign-in attempts per address, so guessing passwords is throttled even when
-- the app runs as many short-lived copies.
create table auth."rateLimit" (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique,
  count         integer not null,
  "lastRequest" bigint not null
);

revoke all on all tables in schema auth from anon, authenticated;
alter table auth.users enable row level security;
alter table auth.sessions enable row level security;
alter table auth.accounts enable row level security;
alter table auth.verifications enable row level security;
alter table auth."rateLimit" enable row level security;

-- Every login has a matching staff record in public.users, kept in step.
create or replace function public.sync_user_from_login()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.users (id, email, name)
  values (new.id, new.email, nullif(new.name, ''))
  on conflict (id) do update
    set email = excluded.email,
        name = coalesce(excluded.name, public.users.name);
  return new;
end $$;

create trigger users_sync_to_public
  after insert or update of email, name on auth.users
  for each row execute function public.sync_user_from_login();
