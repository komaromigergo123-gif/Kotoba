-- Format 13 (v0.14.0): study-time ledger generations (A37).
-- Older clients keep synchronizing format-12 accounts until the account's first format-13 write;
-- from then on every older write path fails on the server. Grants, RLS and the last good
-- revision are unchanged: a rejected write rolls back and leaves the stored row as it was.
create or replace function public.guard_kotoba_pack_snapshot()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.snapshot->>'version' = '13' and new.snapshot->>'version' is distinct from '13' then
    raise exception 'Update Kotoba to v0.14.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '12' and coalesce(new.snapshot->>'version', '') not in ('12', '13') then
    raise exception 'Update Kotoba to v0.12.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '11' and coalesce(new.snapshot->>'version', '') not in ('11', '12', '13') then
    raise exception 'Update Kotoba to v0.11.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '10' and coalesce(new.snapshot->>'version', '') not in ('10', '11', '12', '13') then
    raise exception 'Update Kotoba to v0.10.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '9' and coalesce(new.snapshot->>'version', '') not in ('9', '10', '11', '12', '13') then
    raise exception 'Update Kotoba to v0.9.0 before synchronizing' using errcode = '0A000';
  end if;
  return new;
end $$;

create or replace function kotoba_private.snapshot_id_key(table_name text)
returns text language sql immutable set search_path = '' as $$
  select case table_name when 'metadata' then 'key' when 'packLearning' then 'packId'
    when 'undoCheckpoints' then 'scope' else 'id' end;
$$;

-- Shape checks for rows the client sends: objects with a unique, non-empty string identifier;
-- metadata values are strings; study-time rows satisfy the ledger's constraints.
create or replace function kotoba_private.check_snapshot_rows(table_name text, rows jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  id_key text := kotoba_private.snapshot_id_key(table_name);
begin
  if jsonb_typeof(rows) is distinct from 'array' then
    raise exception 'Invalid % rows', table_name;
  end if;
  if exists(select 1 from jsonb_array_elements(rows) r
            where jsonb_typeof(r) <> 'object' or jsonb_typeof(r->id_key) is distinct from 'string'
              or r->>id_key = '') then
    raise exception 'Invalid % row identifier', table_name;
  end if;
  if (select count(*) <> count(distinct r->>id_key) from jsonb_array_elements(rows) r) then
    raise exception 'Duplicate % row identifier', table_name;
  end if;
  if table_name = 'metadata' and exists(select 1 from jsonb_array_elements(rows) r
                                        where jsonb_typeof(r->'value') is distinct from 'string') then
    raise exception 'Invalid metadata value';
  end if;
  if table_name = 'studyTime' and exists(select 1 from jsonb_array_elements(rows) r where not coalesce(
      r->>'id' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      and jsonb_typeof(r->'day') = 'string' and r->>'day' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and jsonb_typeof(r->'exercise') = 'string' and r->>'exercise' <> ''
      and jsonb_typeof(r->'durationMs') = 'number' and (r->>'durationMs')::numeric > 0
      and (r->>'durationMs')::numeric = trunc((r->>'durationMs')::numeric)
      and (not r ? 'packId' or (jsonb_typeof(r->'packId') = 'string' and r->>'packId' <> ''))
      and (not r ? 'sessionId' or (jsonb_typeof(r->'sessionId') = 'string' and r->>'sessionId' <> ''))
      and (not r ? 'groupId' or (jsonb_typeof(r->'groupId') = 'string' and r->>'groupId' <> '')),
      false)) then
    raise exception 'Invalid study time row';
  end if;
end $$;

-- The single generation marker of a snapshot; null is the initial (unmarked) generation.
create or replace function kotoba_private.study_time_generation(snapshot jsonb)
returns text language plpgsql immutable set search_path = '' as $$
declare
  markers jsonb;
begin
  select coalesce(jsonb_agg(m), '[]'::jsonb) into markers
  from jsonb_array_elements(coalesce(snapshot->'metadata', '[]'::jsonb)) m
  where m->>'key' = 'study-time-generation';
  if jsonb_array_length(markers) > 1 then raise exception 'Duplicate study-time generation'; end if;
  if jsonb_array_length(markers) = 1 and (jsonb_typeof(markers->0->'value') is distinct from 'string'
                                          or markers->0->>'value' = '') then
    raise exception 'Invalid study-time generation';
  end if;
  return markers->0->>'value';
end $$;

-- A complete format-13 library the client can restore: the envelope fields and every table the
-- client requires (optional tables are defaulted by the client and may be absent), each with valid
-- rows. Applied to the stored result of every full snapshot and delta before it is committed.
create or replace function kotoba_private.check_snapshot_envelope(snapshot jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  required constant text[] := array['words','packs','examples','sessions','attempts','settings','metadata'];
  table_name text;
begin
  if snapshot->'format' is distinct from '"kotoba"'::jsonb or snapshot->'version' is distinct from '13'::jsonb
     or jsonb_typeof(snapshot->'exportedAt') is distinct from 'string' then
    raise exception 'Invalid snapshot envelope';
  end if;
  foreach table_name in array required loop
    if not snapshot ? table_name then raise exception 'Missing % table', table_name; end if;
  end loop;
end $$;

revoke all on function kotoba_private.snapshot_id_key(text) from public, anon;
revoke all on function kotoba_private.check_snapshot_rows(text, jsonb) from public, anon;
revoke all on function kotoba_private.study_time_generation(jsonb) from public, anon;
revoke all on function kotoba_private.check_snapshot_envelope(jsonb) from public, anon;

-- Upload receipts (A39): one row per committed operation, bound to the owner, the client's
-- operation ID and the SHA-256 the server computed over the exact payload text it committed.
-- Only the latest 64 per account are kept. Owners can read their own receipts to recover a lost
-- acknowledgement.
create table public.learning_snapshot_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  revision bigint not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (user_id, operation_id)
);
alter table public.learning_snapshot_receipts enable row level security;
create policy own_receipts on public.learning_snapshot_receipts for select to authenticated
  using (user_id = auth.uid() and coalesce(auth.jwt()->>'is_anonymous', 'false') = 'false');
revoke all on public.learning_snapshot_receipts from anon, authenticated;
grant select on public.learning_snapshot_receipts to authenticated;

-- Protocol adoption and every generation change require a full snapshot. A full snapshot that
-- changes the generation must say so (replace_generation) and name the generation it replaces;
-- ordinary saves and deltas keep the stored generation. The payload arrives as JSON text so the
-- server hashes the exact bytes: a supplied content_hash must equal that SHA-256, and a receipt
-- acknowledges a repeated operation ID only for an identical payload.
create or replace function kotoba_private.save_learning_snapshot_v13(
  expected_revision bigint,
  payload_text text,
  expected_generation text default null,
  replace_generation boolean default false,
  operation_id uuid default null,
  content_hash text default null
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  portable constant text[] := array['words','packs','folders','examples','sessions','attempts',
    'settings','metadata','packLearning','undoCheckpoints','corrections','studyTime'];
  current_revision bigint;
  stored jsonb;
  result jsonb;
  table_name text;
  id_key text;
  delta jsonb;
  stored_generation text;
  next_generation text;
  receipt public.learning_snapshot_receipts;
  payload jsonb;
  payload_hash text;
begin
  if uid is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception 'Account required' using errcode = '42501';
  end if;
  -- Lock also covers initial inserts: two revision-zero requests cannot both succeed.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  select revision, snapshot into current_revision, stored from public.learning_snapshots where user_id = uid for update;
  if payload_text is null or octet_length(payload_text) > 67108864 then
    raise exception 'Invalid or oversized snapshot';
  end if;
  payload_hash := encode(sha256(convert_to(payload_text, 'UTF8')), 'hex');
  if operation_id is not null and (content_hash is null or content_hash !~ '^[0-9a-f]{64}$') then
    raise exception 'Invalid operation receipt';
  end if;
  -- The receipt is bound to what the server received, never to a client claim.
  if content_hash is not null and content_hash <> payload_hash then
    raise exception 'Content hash does not match the payload' using errcode = '22023';
  end if;
  if operation_id is not null then
    select * into receipt from public.learning_snapshot_receipts r
      where r.user_id = uid and r.operation_id = save_learning_snapshot_v13.operation_id;
    if found then
      -- A duplicate dispatch of a committed operation is acknowledged, never applied twice;
      -- the same ID with any other payload is never acknowledged.
      if receipt.content_hash <> payload_hash then
        raise exception 'Operation ID reused with different content' using errcode = '22023';
      end if;
      return receipt.revision;
    end if;
  end if;
  if coalesce(current_revision, 0) <> expected_revision then
    raise exception 'Revision conflict' using errcode = '40001';
  end if;
  begin
    payload := payload_text::jsonb;
  exception when others then
    raise exception 'Invalid or oversized snapshot';
  end;
  if jsonb_typeof(payload) is distinct from 'object' then
    raise exception 'Invalid or oversized snapshot';
  end if;
  if payload->>'format' = 'kotoba-delta' then
    if stored->>'version' is distinct from '13' then raise exception 'Initial version 13 snapshot required'; end if;
    if jsonb_typeof(payload->'tables') is distinct from 'object' or (payload - 'format' - 'tables') <> '{}'::jsonb then
      raise exception 'Invalid delta';
    end if;
    result := stored;
    for table_name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not table_name = any(portable) then raise exception 'Unknown table'; end if;
      if jsonb_typeof(delta) is distinct from 'object' or jsonb_typeof(delta->'remove') is distinct from 'array'
         or (delta - 'upsert' - 'remove') <> '{}'::jsonb then
        raise exception 'Invalid delta';
      end if;
      perform kotoba_private.check_snapshot_rows(table_name, delta->'upsert');
      if exists(select 1 from jsonb_array_elements(delta->'remove') r
                where jsonb_typeof(r) is distinct from 'string' or r #>> '{}' = '') then
        raise exception 'Invalid % row identifier', table_name;
      end if;
      if table_name = 'metadata' and ((delta->'remove') ? 'study-time-generation' or exists(
          select 1 from jsonb_array_elements(delta->'upsert') r where r->>'key' = 'study-time-generation')) then
        raise exception 'A study-time generation change requires a full snapshot';
      end if;
      id_key := kotoba_private.snapshot_id_key(table_name);
      result := jsonb_set(result, array[table_name], (
        select coalesce(jsonb_agg(row_data order by row_data->>id_key), '[]'::jsonb) from (
          select old as row_data from jsonb_array_elements(coalesce(result->table_name, '[]'::jsonb)) old
          where not (delta->'remove') ? (old->>id_key)
            and not exists(select 1 from jsonb_array_elements(delta->'upsert') new where new->>id_key = old->>id_key)
          union all select new from jsonb_array_elements(delta->'upsert') new
        ) rows
      ));
    end loop;
  elsif payload->'format' = '"kotoba"'::jsonb then
    if payload->'version' is distinct from '13'::jsonb then raise exception 'Version 13 snapshot required'; end if;
    if exists(select 1 from jsonb_object_keys(payload) k
              where not (k = any(portable) or k in ('format', 'version', 'exportedAt'))) then
      raise exception 'Unknown snapshot field';
    end if;
    foreach table_name in array portable loop
      if payload ? table_name then perform kotoba_private.check_snapshot_rows(table_name, payload->table_name); end if;
    end loop;
    result := payload;
  else
    raise exception 'Invalid or oversized snapshot';
  end if;
  if not (result ? 'folders') then result := jsonb_set(result, '{folders}', '[]'::jsonb); end if;
  if not (result ? 'studyTime') then result := jsonb_set(result, '{studyTime}', '[]'::jsonb); end if;
  perform kotoba_private.check_snapshot_envelope(result);
  next_generation := kotoba_private.study_time_generation(result);
  if stored is not null then
    stored_generation := kotoba_private.study_time_generation(stored);
    if next_generation is distinct from stored_generation then
      if not replace_generation or expected_generation is distinct from stored_generation then
        raise exception 'Study-time generation changed without an explicit replacement';
      end if;
    elsif replace_generation then
      raise exception 'Study-time replacement must carry a new generation';
    end if;
  end if;
  if octet_length(result::text) > 67108864 then
    raise exception 'Invalid or oversized snapshot';
  end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  if operation_id is not null then
    insert into public.learning_snapshot_receipts(user_id, operation_id, revision, content_hash)
      values(uid, operation_id, expected_revision + 1, payload_hash);
    delete from public.learning_snapshot_receipts r where r.user_id = uid and r.operation_id not in (
      select k.operation_id from public.learning_snapshot_receipts k where k.user_id = uid
      order by k.revision desc limit 64);
  end if;
  return expected_revision + 1;
end $$;

revoke all on function kotoba_private.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text) from public, anon;
grant execute on function kotoba_private.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text) to authenticated;

create or replace function public.save_learning_snapshot_v13(
  expected_revision bigint,
  payload_text text,
  expected_generation text default null,
  replace_generation boolean default false,
  operation_id uuid default null,
  content_hash text default null
)
returns bigint language sql security invoker set search_path = '' as $$
  select kotoba_private.save_learning_snapshot_v13(expected_revision, payload_text, expected_generation,
    replace_generation, operation_id, content_hash);
$$;
revoke all on function public.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text) from public, anon;
grant execute on function public.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text) to authenticated;
