-- Only a reply from an unregistered vessel contact can lack an auth user.
-- Store a digest of the provider message identity, never the email headers or alias.
alter table public.messages
  add column inbound_key text,
  alter column author_id drop not null,
  add constraint messages_reply_author check (
    author_id is not null or
    (id <> thread_id and author_role = 'operator' and inbound_key is not null)
  ),
  add constraint messages_inbound_reply check (
    inbound_key is null or (id <> thread_id and inbound_key ~ '^[0-9a-f]{64}$')
  );

create unique index messages_inbound_key_idx
  on public.messages(inbound_key) where inbound_key is not null;

-- All messaging reads and writes use the server's service role, including
-- unread counts. Do not expose notified_email or delivery metadata via REST.
revoke all on public.messages from anon, authenticated, public;

-- Keep the root and reply in one transaction, even for webhook retries.
create function public.update_message_root_status() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  update public.messages
     set status = case when new.author_role = 'operator' then 'responded' else 'new' end
   where id = new.thread_id and id = thread_id and vessel_id = new.vessel_id
     and (new.author_role = 'operator' or author_id = new.author_id);
  if not found then
    raise exception 'Invalid message thread' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function public.update_message_root_status() from public, anon, authenticated;
grant execute on function public.update_message_root_status() to service_role;
create trigger update_message_root_status after insert on public.messages
  for each row when (new.id <> new.thread_id)
  execute function public.update_message_root_status();
