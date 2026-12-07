-- Payments: estimates and invoices sent to a customer by link, and the
-- payments recorded against an invoice. Money is kept in whole cents.

create table public.invoices (
  id              uuid primary key default gen_random_uuid(),
  location_id     uuid not null references public.locations (id) on delete cascade,
  kind            text not null check (kind in ('estimate', 'invoice')),
  -- Counts up per business and kind: Estimate 1, 2, 3... Invoice 1, 2, 3...
  number          integer not null check (number > 0),  -- set by a trigger
  contact_id      uuid not null references public.contacts (id) on delete cascade,
  opportunity_id  uuid references public.opportunities (id) on delete set null,
  -- The estimate an invoice was made from, if any.
  from_estimate   uuid references public.invoices (id) on delete set null,
  title           text not null check (length(trim(title)) > 0),
  -- [{description, quantity, unit_cents}]
  items           jsonb not null default '[]',
  notes           text,
  discount_cents  integer not null default 0 check (discount_cents >= 0),
  -- Sales tax as a percent of what is left after the discount, e.g. 10.25.
  tax_percent     numeric(6, 3) not null default 0 check (tax_percent >= 0 and tax_percent <= 100),
  subtotal_cents  integer not null default 0 check (subtotal_cents >= 0),
  tax_cents       integer not null default 0 check (tax_cents >= 0),
  total_cents     integer not null default 0 check (total_cents >= 0),
  status          text not null default 'draft'
                  check (status in ('draft', 'sent', 'accepted', 'declined', 'paid', 'void')),
  due_date        date,
  -- The hard-to-guess part of the customer's link.
  slug            text not null unique check (slug ~ '^[a-z0-9]{16,40}$'),
  sent_at         timestamptz,
  viewed_at       timestamptz,
  answered_at     timestamptz,
  created_by      uuid references public.users (id) on delete set null,
  date_added      timestamptz not null default now(),
  date_updated    timestamptz not null default now(),
  unique (location_id, kind, number),
  check ((kind = 'estimate' and status <> 'paid') or (kind = 'invoice' and status not in ('accepted', 'declined')))
);

create table public.payments (
  id                   uuid primary key default gen_random_uuid(),
  location_id          uuid not null references public.locations (id) on delete cascade,
  invoice_id           uuid not null references public.invoices (id) on delete cascade,
  amount_cents         integer not null check (amount_cents > 0),
  method               text not null check (method in ('cash', 'check', 'card', 'bank', 'financing', 'other')),
  reference            text,
  received_on          date not null default current_date,
  -- Set when the money came through a connected processor instead of being typed in.
  provider             text,
  provider_payment_id  text,
  recorded_by          uuid references public.users (id) on delete set null,
  date_added           timestamptz not null default now(),
  unique (provider, provider_payment_id)
);

-- The last number handed out per business and kind. A number is never used
-- twice, even after an estimate or invoice is deleted.
create table public.invoice_counters (
  location_id  uuid not null references public.locations (id) on delete cascade,
  kind         text not null check (kind in ('estimate', 'invoice')),
  last_number  integer not null default 0,
  primary key (location_id, kind)
);

create or replace function public.invoices_number()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.invoice_counters as c (location_id, kind, last_number)
  values (new.location_id, new.kind, 1)
  on conflict (location_id, kind) do update set last_number = c.last_number + 1
  returning c.last_number into new.number;
  return new;
end $$;

create trigger invoices_number before insert on public.invoices
  for each row execute function public.invoices_number();

create index invoices_location_idx on public.invoices (location_id, kind, date_added desc);
create index invoices_contact_idx on public.invoices (contact_id, date_added desc);
create index payments_invoice_idx on public.payments (invoice_id, received_on);
create index payments_location_idx on public.payments (location_id, received_on desc);

create trigger invoices_touch before update on public.invoices
  for each row execute function public.set_date_updated();

-- Everything on an invoice must belong to the same business.
-- Runs with the owner's rights: someone who only sees their own assigned
-- contacts can still record a payment on an invoice for another contact.
create or replace function public.invoices_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.contacts c where c.id = new.contact_id and c.location_id = new.location_id) then
    raise exception 'that contact belongs to another business' using errcode = '23514';
  end if;
  if new.opportunity_id is not null and not exists (
    select 1 from public.opportunities o where o.id = new.opportunity_id and o.location_id = new.location_id
  ) then
    raise exception 'that opportunity belongs to another business' using errcode = '23514';
  end if;
  if new.from_estimate is not null and not exists (
    select 1 from public.invoices e where e.id = new.from_estimate and e.location_id = new.location_id and e.kind = 'estimate'
  ) then
    raise exception 'that estimate belongs to another business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger invoices_check before insert or update on public.invoices
  for each row execute function public.invoices_check();

create or replace function public.payments_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.invoices i where i.id = new.invoice_id and i.location_id = new.location_id and i.kind = 'invoice'
  ) then
    raise exception 'a payment needs an invoice of the same business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger payments_check before insert or update on public.payments
  for each row execute function public.payments_check();

-- Only the numbering trigger touches the counters.
alter table public.invoice_counters enable row level security;
revoke all on public.invoice_counters from anon, authenticated;

alter table public.invoices enable row level security;
alter table public.payments enable row level security;

-- Anyone on the team writes estimates and invoices and records payments;
-- only an admin removes them.
create policy invoices_member_read on public.invoices
  for select to authenticated using (public.is_location_member(location_id));
create policy invoices_member_insert on public.invoices
  for insert to authenticated with check (public.is_location_member(location_id));
create policy invoices_member_update on public.invoices
  for update to authenticated
  using (public.is_location_member(location_id))
  with check (public.is_location_member(location_id));
create policy invoices_admin_delete on public.invoices
  for delete to authenticated using (public.is_location_admin(location_id));

create policy payments_member_read on public.payments
  for select to authenticated using (public.is_location_member(location_id));
create policy payments_member_insert on public.payments
  for insert to authenticated
  with check (public.is_location_member(location_id) and recorded_by = auth.uid() and provider is null);
create policy payments_admin_delete on public.payments
  for delete to authenticated using (public.is_location_admin(location_id));

grant select, insert, update, delete on public.invoices to authenticated;
grant select, insert, delete on public.payments to authenticated;

-- The business's own Stripe account, connected with one button. Customers pay
-- that account directly; this site never holds the money. Only server code
-- reads or writes this table.
create table public.stripe_accounts (
  location_id        uuid primary key references public.locations (id) on delete cascade,
  account_id         text not null unique check (account_id ~ '^acct_[A-Za-z0-9]{6,60}$'),
  -- Stripe says the account can take card payments.
  charges_enabled    boolean not null default false,
  -- The owner finished Stripe's sign-up questions.
  details_submitted  boolean not null default false,
  connected_by       uuid references public.users (id) on delete set null,
  date_added         timestamptz not null default now(),
  date_updated       timestamptz not null default now()
);

create trigger stripe_accounts_touch before update on public.stripe_accounts
  for each row execute function public.set_date_updated();

alter table public.stripe_accounts enable row level security;
revoke all on public.stripe_accounts from anon, authenticated;
