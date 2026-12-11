-- Funnels: landing pages a business builds from a template and shares by
-- link, for example as the place an ad sends people. A page shows the
-- business's photos, prices and reviews with one of its lead forms built in,
-- so whoever fills it in lands in Contacts like any other form answer.
-- The public never touches this table; the app looks a page up by its link.

create table public.site_pages (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  -- The hard-to-guess part of the page's public link.
  slug         text not null unique check (slug ~ '^[a-z0-9]{8,40}$'),
  name         text not null check (length(trim(name)) > 0 and length(name) <= 120),
  -- Which layout the page uses. Only one so far.
  template     text not null default 'quote' check (template in ('quote')),
  -- Words, photo links, prices and reviews, checked by the app before saving.
  content      jsonb not null default '{}',
  -- The form built into the page. Without one the page shows only the phone number.
  form_id      uuid references public.forms (id) on delete set null,
  is_active    boolean not null default true,
  date_added   timestamptz not null default now(),
  date_updated timestamptz not null default now()
);

create index site_pages_location_idx on public.site_pages (location_id, date_added);

create trigger site_pages_touch before update on public.site_pages
  for each row execute function public.set_date_updated();

-- A page's form must belong to the same business.
create or replace function public.site_pages_check()
returns trigger language plpgsql as $$
begin
  if new.form_id is not null and not exists (
    select 1 from public.forms f where f.id = new.form_id and f.location_id = new.location_id
  ) then
    raise exception 'that form belongs to another business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger site_pages_check before insert or update on public.site_pages
  for each row execute function public.site_pages_check();

alter table public.site_pages enable row level security;

create policy site_pages_member_read on public.site_pages
  for select to authenticated using (public.is_location_member(location_id));
create policy site_pages_admin_write on public.site_pages
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

grant select, insert, update, delete on public.site_pages to authenticated;
