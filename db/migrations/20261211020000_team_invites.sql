-- Invite links for team members. An admin adds someone to their business and
-- gets a link to send them; opening it lets that person choose a password.
-- (They can also skip the link and sign in with Google or Apple using the
-- same email.) Only a fingerprint of each link is stored.
create table public.team_invites (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  user_id      uuid not null references public.users (id) on delete cascade,
  -- sha256 of the secret part of the link, as 64 hex characters.
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at   timestamptz not null,
  used_at      timestamptz,
  created_by   uuid references public.users (id) on delete set null,
  date_added   timestamptz not null default now()
);

create index team_invites_member_idx on public.team_invites (location_id, user_id);

alter table public.team_invites enable row level security;

-- No policies on purpose: the app reads and writes it as the system after
-- checking who is asking, and the join screen has nobody signed in.
revoke all on public.team_invites from anon, authenticated;
