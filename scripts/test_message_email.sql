-- Run after the migration as postgres in a disposable database or staging.
-- Existing vessels and users (if present) supply foreign keys.
begin;
set local role service_role;
do $$
declare
  thread uuid := gen_random_uuid();
  researcher uuid;
  vessel integer;
  key text := repeat('a',64);
begin
  select id into researcher from public.profiles limit 1;
  select id into vessel from public.vessels limit 1;
  if researcher is null or vessel is null then raise exception 'Need one vessel and one researcher'; end if;
  if has_table_privilege('authenticated','public.messages','select') or
     has_table_privilege('anon','public.messages','insert') then
    raise exception 'Direct access to private routing information';
  end if;
  insert into public.messages(id,thread_id,vessel_id,author_id,author_role,body)
    values(thread,thread,vessel,researcher,'scientist','question');
  insert into public.messages(thread_id,vessel_id,author_role,body,inbound_key)
    values(thread,vessel,'operator','guest reply',key);
  if (select status from public.messages where id=thread) <> 'responded' then
    raise exception 'Operator reply did not mark thread responded';
  end if;
  insert into public.messages(thread_id,vessel_id,author_id,author_role,body,inbound_key)
    values(thread,vessel,researcher,'scientist','follow up',repeat('b',64));
  begin
    insert into public.messages(thread_id,vessel_id,author_role,body,inbound_key)
      values(thread,vessel,'operator','retry',key);
    raise exception 'Duplicate was accepted';
  exception when unique_violation then null;
  end;
  if (select status from public.messages where id=thread) <> 'new' then
    raise exception 'Retry changed status or follow-up failed';
  end if;
  begin
    insert into public.messages(thread_id,vessel_id,author_role,body)
      values(thread,vessel,'operator','no credentials');
    raise exception 'Guest without inbound key was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.messages(thread_id,vessel_id,author_role,body,inbound_key)
      values(thread,vessel,'scientist','anonymous',repeat('c',64));
    raise exception 'Anonymous scientist was accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.messages(thread_id,vessel_id,author_role,body,inbound_key)
      values(gen_random_uuid(),vessel,'operator','orphan',repeat('d',64));
    raise exception 'Orphan was accepted';
  exception when check_violation then null;
  end;
end $$;
rollback;
