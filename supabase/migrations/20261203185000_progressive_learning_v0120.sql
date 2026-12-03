-- Keep existing callers working until the account writes its first v12 snapshot.
create or replace function public.guard_kotoba_pack_snapshot()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.snapshot->>'version' = '12' and new.snapshot->>'version' is distinct from '12' then
    raise exception 'Update Kotoba to v0.12.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '11' and coalesce(new.snapshot->>'version', '') not in ('11', '12') then
    raise exception 'Update Kotoba to v0.11.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '10' and coalesce(new.snapshot->>'version', '') not in ('10', '11', '12') then
    raise exception 'Update Kotoba to v0.10.0 before synchronizing' using errcode = '0A000';
  end if;
  if old.snapshot->>'version' = '9' and coalesce(new.snapshot->>'version', '') not in ('9', '10', '11', '12') then
    raise exception 'Update Kotoba to v0.9.0 before synchronizing' using errcode = '0A000';
  end if;
  return new;
end $$;

create schema if not exists kotoba_private;
revoke all on schema kotoba_private from public, anon;
grant usage on schema kotoba_private to authenticated;

create or replace function kotoba_private.save_learning_snapshot_v12(expected_revision bigint, payload jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  current_revision bigint;
  result jsonb;
  table_name text;
  id_key text;
  delta jsonb;
begin
  if uid is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception 'Account required' using errcode = '42501';
  end if;
  -- Lock also covers initial inserts: two revision-zero requests cannot both succeed.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  select revision, snapshot into current_revision, result from public.learning_snapshots where user_id = uid for update;
  if coalesce(current_revision, 0) <> expected_revision then
    raise exception 'Revision conflict' using errcode = '40001';
  end if;
  if octet_length(payload::text) > 67108864 then raise exception 'Payload exceeds 64 MiB expanded JSON'; end if;
  if payload->>'format' = 'kotoba-delta' then
    if result->>'version' is distinct from '12' then raise exception 'Initial version 12 snapshot required'; end if;
    for table_name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not table_name = any(array['words','packs','folders','examples','sessions','attempts','settings','metadata','packLearning','undoCheckpoints','corrections','studyTime']) then raise exception 'Unknown table'; end if;
      id_key := case table_name when 'metadata' then 'key' when 'packLearning' then 'packId' when 'undoCheckpoints' then 'scope' else 'id' end;
      result := jsonb_set(result, array[table_name], (
        select coalesce(jsonb_agg(row_data order by row_data->>id_key), '[]'::jsonb) from (
          select old as row_data from jsonb_array_elements(coalesce(result->table_name, '[]'::jsonb)) old
          where not (delta->'remove') ? (old->>id_key)
            and not exists(select 1 from jsonb_array_elements(delta->'upsert') new where new->>id_key = old->>id_key)
          union all select new from jsonb_array_elements(delta->'upsert') new
        ) rows
      ));
    end loop;
  else
    if payload->>'version' is distinct from '12' then raise exception 'Version 12 snapshot required'; end if;
    result := payload;
  end if;
  result := jsonb_set(result, '{version}', '12'::jsonb);
  if not (result ? 'folders') then
    result := jsonb_set(result, '{folders}', '[]'::jsonb);
  end if;
  if not (result ? 'studyTime') then
    result := jsonb_set(result, '{studyTime}', '[]'::jsonb);
  end if;
  if jsonb_typeof(result->'studyTime') is distinct from 'array' then
    raise exception 'Study time must be an array';
  end if;
  if result->>'format' is distinct from 'kotoba' or result->>'version' is distinct from '12' or octet_length(result::text) > 67108864 then raise exception 'Invalid or oversized snapshot'; end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  return expected_revision + 1;
end $$;

revoke all on function kotoba_private.save_learning_snapshot_v12(bigint, jsonb) from public, anon;
grant execute on function kotoba_private.save_learning_snapshot_v12(bigint, jsonb) to authenticated;

create or replace function public.save_learning_snapshot_v12(expected_revision bigint, payload jsonb)
returns bigint language sql security invoker set search_path = '' as $$
  select kotoba_private.save_learning_snapshot_v12(expected_revision, payload);
$$;
revoke all on function public.save_learning_snapshot_v12(bigint, jsonb) from public, anon;
grant execute on function public.save_learning_snapshot_v12(bigint, jsonb) to authenticated;
