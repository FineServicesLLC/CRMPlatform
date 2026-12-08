-- Media Storage: photos and documents a business keeps, optionally filed
-- under a contact. The bytes live in the host's file store; this table is the
-- index. A file can be given a hard-to-guess public link to send a customer.

create table public.media_files (
  id            uuid primary key default gen_random_uuid(),
  location_id   uuid not null references public.locations (id) on delete cascade,
  contact_id    uuid references public.contacts (id) on delete set null,
  name          text not null check (length(trim(name)) > 0 and length(name) <= 200),
  content_type  text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf')),
  size_bytes    integer not null check (size_bytes > 0),
  -- Where the bytes are in the file store. Never shown to anyone.
  storage_key   text not null unique check (storage_key ~ '^[0-9a-f-]{36}/[0-9a-f]{32}$'),
  -- Set while a public link is switched on.
  public_slug   text unique check (public_slug ~ '^[a-z0-9]{20,40}$'),
  uploaded_by   uuid references public.users (id) on delete set null,
  date_added    timestamptz not null default now()
);

create index media_files_location_idx on public.media_files (location_id, date_added desc);
create index media_files_contact_idx on public.media_files (contact_id, date_added desc) where contact_id is not null;

-- A file's contact must belong to the same business. Runs with the owner's
-- rights so someone who only sees their assigned contacts gets a clear answer.
create or replace function public.media_files_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.contact_id is not null and not exists (
    select 1 from public.contacts c where c.id = new.contact_id and c.location_id = new.location_id
  ) then
    raise exception 'that contact belongs to another business' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger media_files_check before insert or update on public.media_files
  for each row execute function public.media_files_check();

alter table public.media_files enable row level security;

-- Anyone on the team adds, renames and files; only an admin deletes.
create policy media_files_member_read on public.media_files
  for select to authenticated using (public.is_location_member(location_id));
create policy media_files_member_insert on public.media_files
  for insert to authenticated with check (public.is_location_member(location_id) and uploaded_by = auth.uid());
create policy media_files_member_update on public.media_files
  for update to authenticated
  using (public.is_location_member(location_id))
  with check (public.is_location_member(location_id));
create policy media_files_admin_delete on public.media_files
  for delete to authenticated using (public.is_location_admin(location_id));

grant select, insert, delete on public.media_files to authenticated;
grant update (name, contact_id, public_slug) on public.media_files to authenticated;
