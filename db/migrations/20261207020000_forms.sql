-- Lead forms: a form the business builds, shares by link, and whose answers
-- become contacts. The public never touches these tables directly; the app
-- looks a form up by its link and writes the answer as system work.

create table public.forms (
  id                 uuid primary key default gen_random_uuid(),
  location_id        uuid not null references public.locations (id) on delete cascade,
  -- The hard-to-guess part of the form's public link.
  slug               text not null unique check (slug ~ '^[a-z0-9]{8,40}$'),
  name               text not null check (length(trim(name)) > 0),
  headline           text,
  intro              text,
  -- Extra questions beyond name, phone and email: [{key, label, type, options, required}].
  fields             jsonb not null default '[]',
  submit_label       text not null default 'Get my free quote',
  thanks             text not null default 'Thanks! We got your request and will be in touch shortly.',
  -- Added to every contact that fills the form in.
  tag                text,
  -- Where a new opportunity is opened, if anywhere.
  pipeline_stage_id  uuid references public.pipeline_stages (id) on delete set null,
  is_active          boolean not null default true,
  date_added         timestamptz not null default now(),
  date_updated       timestamptz not null default now()
);

create table public.form_submissions (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references public.locations (id) on delete cascade,
  form_id      uuid not null references public.forms (id) on delete cascade,
  contact_id   uuid references public.contacts (id) on delete set null,
  answers      jsonb not null default '{}',
  -- A one-way fingerprint of the sender's address, only to slow down floods.
  sender_hash  text,
  date_added   timestamptz not null default now()
);

create index forms_location_idx on public.forms (location_id, date_added);
create index form_submissions_form_idx on public.form_submissions (form_id, date_added desc);
create index form_submissions_sender_idx on public.form_submissions (form_id, sender_hash, date_added desc);

create trigger forms_touch before update on public.forms
  for each row execute function public.set_date_updated();

-- A form's stage and a submission's form must belong to the same business.
create or replace function public.forms_check()
returns trigger language plpgsql as $$
begin
  if new.pipeline_stage_id is not null and not exists (
    select 1 from public.pipeline_stages s where s.id = new.pipeline_stage_id and s.location_id = new.location_id
  ) then
    raise exception 'that stage belongs to another business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger forms_check before insert or update on public.forms
  for each row execute function public.forms_check();

create or replace function public.form_submissions_check()
returns trigger language plpgsql as $$
begin
  if not exists (select 1 from public.forms f where f.id = new.form_id and f.location_id = new.location_id) then
    raise exception 'submission does not belong to that form' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger form_submissions_check before insert or update on public.form_submissions
  for each row execute function public.form_submissions_check();

alter table public.forms enable row level security;
alter table public.form_submissions enable row level security;

create policy forms_member_read on public.forms
  for select to authenticated using (public.is_location_member(location_id));
create policy forms_admin_write on public.forms
  for all to authenticated
  using (public.is_location_admin(location_id))
  with check (public.is_location_admin(location_id));

-- Answers can be read by the business. Nobody signed in writes them; they
-- only arrive through the public form.
create policy form_submissions_member_read on public.form_submissions
  for select to authenticated using (public.is_location_member(location_id));

grant select, insert, update, delete on public.forms to authenticated;
grant select on public.form_submissions to authenticated;
