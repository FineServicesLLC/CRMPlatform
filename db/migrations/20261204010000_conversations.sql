-- Conversations: one thread per contact, holding every text, email, call
-- note and internal comment, in the shape of the reference's conversations
-- and messages.

create table public.conversations (
  id                      uuid primary key default gen_random_uuid(),
  location_id             uuid not null references public.locations (id) on delete cascade,
  contact_id              uuid not null references public.contacts (id) on delete cascade,
  ghl_id                  text,
  type                    text not null default 'TYPE_PHONE'
                          check (type in ('TYPE_PHONE', 'TYPE_EMAIL', 'TYPE_FB_MESSENGER', 'TYPE_REVIEW', 'TYPE_GROUP_SMS')),
  assigned_to             uuid references public.users (id) on delete set null,
  last_message_body       text,
  last_message_type       text,
  last_message_direction  text,
  last_message_at         timestamptz,
  unread_count            integer not null default 0 check (unread_count >= 0),
  starred                 boolean not null default false,
  inbox                   boolean not null default true,
  deleted_at              timestamptz,
  date_added              timestamptz not null default now(),
  date_updated            timestamptz not null default now(),
  unique (location_id, contact_id),
  unique (location_id, ghl_id)
);

create index conversations_inbox_idx
  on public.conversations (location_id, last_message_at desc nulls last) where deleted_at is null;

create table public.messages (
  id                   uuid primary key default gen_random_uuid(),
  location_id          uuid not null references public.locations (id) on delete cascade,
  conversation_id      uuid not null references public.conversations (id) on delete cascade,
  contact_id           uuid not null references public.contacts (id) on delete cascade,
  ghl_id               text,
  -- TYPE_SMS, TYPE_EMAIL, TYPE_CALL, TYPE_INTERNAL_COMMENT, ... as in the reference.
  message_type         text not null check (message_type ~ '^TYPE_[A-Z_]+$'),
  direction            text not null check (direction in ('inbound', 'outbound')),
  status               text not null default 'pending' check (status in (
                         'connected', 'delivered', 'failed', 'opened', 'pending', 'read',
                         'scheduled', 'sent', 'undelivered', 'clicked', 'opt_out', 'queued')),
  body                 text not null default '',
  subject              text,
  from_address         text,
  to_address           text,
  attachments          jsonb not null default '[]',
  source               text not null default 'app'
                       check (source in ('workflow', 'bulk_actions', 'campaign', 'api', 'app', 'import')),
  user_id              uuid references public.users (id) on delete set null,
  provider             text,
  provider_message_id  text,
  error                text,
  date_added           timestamptz not null default now(),
  date_updated         timestamptz not null default now(),
  unique (location_id, ghl_id),
  unique (provider, provider_message_id)
);

create index messages_thread_idx on public.messages (conversation_id, date_added);
create index messages_contact_idx on public.messages (contact_id, date_added);

create trigger conversations_touch before update on public.conversations
  for each row execute function public.set_date_updated();
create trigger messages_touch before update on public.messages
  for each row execute function public.set_date_updated();

-- Keeps the thread's preview line and unread count right, whoever adds the
-- message. Internal comments never count as unread.
create or replace function public.messages_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.conversations c
     set last_message_body = left(coalesce(nullif(new.body, ''), new.subject, ''), 300),
         last_message_type = new.message_type,
         last_message_direction = new.direction,
         last_message_at = new.date_added,
         unread_count = c.unread_count
           + case when new.direction = 'inbound' and new.source <> 'import' then 1 else 0 end,
         inbox = true,
         deleted_at = null
   where c.id = new.conversation_id
     and (c.last_message_at is null or c.last_message_at <= new.date_added);
  -- An older message arriving late still counts as unread.
  if not found and new.direction = 'inbound' and new.source <> 'import' then
    update public.conversations c set unread_count = c.unread_count + 1 where c.id = new.conversation_id;
  end if;
  if new.source <> 'import' then
    update public.contacts set last_activity = greatest(coalesce(last_activity, new.date_added), new.date_added)
     where id = new.contact_id;
  end if;
  return new;
end $$;

create trigger messages_summary after insert on public.messages
  for each row execute function public.messages_after_insert();

-- A message must sit in its own contact's thread, in its own business.
create or replace function public.messages_before_insert()
returns trigger language plpgsql as $$
begin
  if not exists (
    select 1 from public.conversations c
     where c.id = new.conversation_id and c.contact_id = new.contact_id and c.location_id = new.location_id
  ) then
    raise exception 'message does not belong to that conversation' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger messages_check before insert on public.messages
  for each row execute function public.messages_before_insert();

create trigger messages_log after insert on public.messages
  for each row execute function public.log_event('Message');

alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Both follow the contact's visibility.
create policy conversations_member_all on public.conversations
  for all to authenticated
  using (public.is_location_member(location_id) and exists (
    select 1 from public.contacts c where c.id = contact_id and c.location_id = conversations.location_id))
  with check (public.is_location_member(location_id) and exists (
    select 1 from public.contacts c where c.id = contact_id and c.location_id = conversations.location_id));

create policy messages_member_read on public.messages
  for select to authenticated
  using (public.is_location_member(location_id) and exists (
    select 1 from public.contacts c where c.id = contact_id and c.location_id = messages.location_id));
create policy messages_member_insert on public.messages
  for insert to authenticated
  with check (
    public.is_location_member(location_id)
    and exists (select 1 from public.contacts c where c.id = contact_id and c.location_id = messages.location_id)
    -- A person can only add their own outgoing message, not yet sent, or
    -- their own internal comment. Incoming messages and delivery results
    -- come from the system.
    and user_id = auth.uid() and direction = 'outbound' and source = 'app'
    and provider is null and provider_message_id is null
    and (status = 'pending' or (message_type = 'TYPE_INTERNAL_COMMENT' and status = 'delivered'))
  );

grant select, insert, update, delete on public.conversations to authenticated;
-- Messages are a record: people add them, only the system changes them.
grant select, insert on public.messages to authenticated;
