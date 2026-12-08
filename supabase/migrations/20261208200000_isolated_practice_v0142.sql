-- Format 14 (v0.14.2): isolated difficult-word practice (D10, D11).
-- Format 14 marks a library that may hold isolated practice sessions (session IDs starting with
-- `isolated-`), which a format-13 client would count as progression evidence. Format-13 clients
-- keep synchronizing format-13 accounts until the account's first format-14 write; from then on
-- every older write path fails on the server with 'Update Kotoba to v0.14.2 before synchronizing'
-- and older downloads fail client validation. Stored rows, revisions, receipts, grants and RLS are
-- unchanged: no data is rewritten, and a rejected write rolls back.
create or replace function public.guard_kotoba_pack_snapshot()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.snapshot->>'version' = '14' and new.snapshot->>'version' is distinct from '14' then
    raise exception 'Update Kotoba to v0.14.2 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '13' and coalesce(new.snapshot->>'version', '') not in ('13', '14') then
    raise exception 'Update Kotoba to v0.14.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '12' and coalesce(new.snapshot->>'version', '') not in ('12', '13', '14') then
    raise exception 'Update Kotoba to v0.12.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '11' and coalesce(new.snapshot->>'version', '') not in ('11', '12', '13', '14') then
    raise exception 'Update Kotoba to v0.11.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '10' and coalesce(new.snapshot->>'version', '') not in ('10', '11', '12', '13', '14') then
    raise exception 'Update Kotoba to v0.10.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '9' and coalesce(new.snapshot->>'version', '') not in ('9', '10', '11', '12', '13', '14') then
    raise exception 'Update Kotoba to v0.9.0 before synchronizing' using errcode = '0A000';
  end if;
  return new;
end $$;

-- A complete library the client can restore, in format 13 or 14. Each RPC additionally requires
-- its own format for full snapshots and for the stored base of a delta.
create or replace function kotoba_private.check_snapshot_envelope(snapshot jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  required constant text[] := array['words','packs','examples','sessions','attempts','settings','metadata'];
  table_name text;
begin
  if snapshot->'format' is distinct from '"kotoba"'::jsonb
     or coalesce(snapshot->'version' not in ('13'::jsonb, '14'::jsonb), true)
     or jsonb_typeof(snapshot->'exportedAt') is distinct from 'string' then
    raise exception 'Invalid snapshot envelope';
  end if;
  foreach table_name in array required loop
    if not snapshot ? table_name then raise exception 'Missing % table', table_name; end if;
  end loop;
end $$;

-- The format-13 save (v0.14.0) generalized to one target format. The format-13 and format-14
-- RPCs differ only in the format they accept and in the format-14 writer barrier.
create or replace function kotoba_private.save_learning_snapshot_format(
  target_version integer,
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
      where r.user_id = uid and r.operation_id = save_learning_snapshot_format.operation_id;
    if found then
      -- A duplicate dispatch of a committed operation is acknowledged, never applied twice;
      -- the same ID with any other payload is never acknowledged.
      if receipt.content_hash <> payload_hash then
        raise exception 'Operation ID reused with different content' using errcode = '22023';
      end if;
      return receipt.revision;
    end if;
  end if;
  -- Writer barrier (D11): once an account holds format 14, a format-13 writer is refused whatever
  -- it sends. Receipts above still acknowledge operations committed before adoption (A39).
  if stored->>'version' = '14' and target_version < 14 then
    raise exception 'Update Kotoba to v0.14.2 before synchronizing' using errcode = '0A000';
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
    if stored->>'version' is distinct from target_version::text then
      raise exception 'Initial version % snapshot required', target_version;
    end if;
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
    if payload->'version' is distinct from to_jsonb(target_version) then
      raise exception 'Version % snapshot required', target_version;
    end if;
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

revoke all on function kotoba_private.save_learning_snapshot_format(integer, bigint, text, text, boolean, uuid, text) from public, anon;
grant execute on function kotoba_private.save_learning_snapshot_format(integer, bigint, text, text, boolean, uuid, text) to authenticated;

create or replace function kotoba_private.save_learning_snapshot_v13(
  expected_revision bigint,
  payload_text text,
  expected_generation text default null,
  replace_generation boolean default false,
  operation_id uuid default null,
  content_hash text default null
)
returns bigint language sql security invoker set search_path = '' as $$
  select kotoba_private.save_learning_snapshot_format(13, expected_revision, payload_text,
    expected_generation, replace_generation, operation_id, content_hash);
$$;
revoke all on function kotoba_private.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text) from public, anon;
grant execute on function kotoba_private.save_learning_snapshot_v13(bigint, text, text, boolean, uuid, text) to authenticated;

create or replace function kotoba_private.save_learning_snapshot_v14(
  expected_revision bigint,
  payload_text text,
  expected_generation text default null,
  replace_generation boolean default false,
  operation_id uuid default null,
  content_hash text default null
)
returns bigint language sql security invoker set search_path = '' as $$
  select kotoba_private.save_learning_snapshot_format(14, expected_revision, payload_text,
    expected_generation, replace_generation, operation_id, content_hash);
$$;
revoke all on function kotoba_private.save_learning_snapshot_v14(bigint, text, text, boolean, uuid, text) from public, anon;
grant execute on function kotoba_private.save_learning_snapshot_v14(bigint, text, text, boolean, uuid, text) to authenticated;

create or replace function public.save_learning_snapshot_v14(
  expected_revision bigint,
  payload_text text,
  expected_generation text default null,
  replace_generation boolean default false,
  operation_id uuid default null,
  content_hash text default null
)
returns bigint language sql security invoker set search_path = '' as $$
  select kotoba_private.save_learning_snapshot_v14(expected_revision, payload_text, expected_generation,
    replace_generation, operation_id, content_hash);
$$;
revoke all on function public.save_learning_snapshot_v14(bigint, text, text, boolean, uuid, text) from public, anon;
grant execute on function public.save_learning_snapshot_v14(bigint, text, text, boolean, uuid, text) to authenticated;
