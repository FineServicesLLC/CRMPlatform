-- Memberships: service plans a business sells (a yearly maintenance plan, a
-- monthly cleaning) and the customers on each plan, with the day each one is
-- next due to renew.

create table public.membership_plans (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  name         text not null check (length(trim(name)) > 0 and length(name) <= 120),
  description  text check (description is null or length(description) <= 1000),
  price_cents  integer not null check (price_cents >= 0),
  -- How often it renews.
  every        text not null check (every in ('month', 'quarter', 'year')),
  -- Plans that are no longer sold stay for the members still on them.
  active       boolean not null default true,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now()
);

create table public.memberships (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  plan_id      uuid not null references public.membership_plans (id) on delete restrict,
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  status       text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  started_on   date not null default current_date,
  renews_on    date not null,
  notes        text check (notes is null or length(notes) <= 1000),
  -- The invoice written for the latest renewal, if one was.
  last_invoice uuid references public.invoices (id) on delete set null,
  created_by   uuid references public.users (id) on delete set null,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now()
);

create index membership_plans_location_idx on public.membership_plans (location_id, active, name);
create index memberships_location_idx on public.memberships (location_id, status, renews_on);
create index memberships_contact_idx on public.memberships (contact_id);
-- A customer is on a given plan once at a time.
create unique index memberships_one_live on public.memberships (plan_id, contact_id) where status <> 'cancelled';

create trigger membership_plans_touch before update on public.membership_plans
  for each row execute function public.set_date_updated();
create trigger memberships_touch before update on public.memberships
  for each row execute function public.set_date_updated();

-- The plan and the customer must belong to the same business as the membership.
create or replace function public.memberships_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.membership_plans p where p.id = new.plan_id and p.location_id = new.location_id) then
    raise exception 'that plan belongs to another business' using errcode = '23514';
  end if;
  if not exists (select 1 from public.contacts c where c.id = new.contact_id and c.location_id = new.location_id) then
    raise exception 'that contact belongs to another business' using errcode = '23514';
  end if;
  if new.last_invoice is not null and not exists (
    select 1 from public.invoices i where i.id = new.last_invoice and i.location_id = new.location_id
  ) then
    raise exception 'that invoice belongs to another business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger memberships_check before insert or update on public.memberships
  for each row execute function public.memberships_check();

alter table public.membership_plans enable row level security;
alter table public.memberships enable row level security;

-- Admins decide what plans exist and what they cost; anyone on the team
-- signs customers up and renews them.
create policy membership_plans_member_read on public.membership_plans
  for select to authenticated using (public.is_location_member(location_id));
create policy membership_plans_admin_insert on public.membership_plans
  for insert to authenticated with check (public.is_location_admin(location_id));
create policy membership_plans_admin_update on public.membership_plans
  for update to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));
create policy membership_plans_admin_delete on public.membership_plans
  for delete to authenticated using (public.is_location_admin(location_id));

create policy memberships_member_read on public.memberships
  for select to authenticated using (public.is_location_member(location_id));
create policy memberships_member_insert on public.memberships
  for insert to authenticated with check (public.is_location_member(location_id));
create policy memberships_member_update on public.memberships
  for update to authenticated
  using (public.is_location_member(location_id))
  with check (public.is_location_member(location_id));
create policy memberships_admin_delete on public.memberships
  for delete to authenticated using (public.is_location_admin(location_id));

grant select, insert, update, delete on public.membership_plans to authenticated;
grant select, insert, update, delete on public.memberships to authenticated;
