-- Protect v8 pack activity and manual recovery metadata from older writers.
-- v0.6.0 protocol barrier: old clients cannot write after a v6 snapshot.
create or replace function public.save_learning_snapshot(expected_revision bigint, payload jsonb)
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
  if result->>'version' in ('6', '7', '8') then raise exception 'Update Kotoba to v0.6.0 before synchronizing' using errcode = '0A000'; end if;
  if payload->>'format' = 'kotoba-delta' then
    if result is null then raise exception 'Initial snapshot required'; end if;
    for table_name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not table_name = any(array['words','packs','examples','sessions','attempts','settings','metadata','packLearning','undoCheckpoints','corrections']) then raise exception 'Unknown table'; end if;
      id_key := case table_name when 'metadata' then 'key' when 'packLearning' then 'packId' when 'undoCheckpoints' then 'scope' else 'id' end;
      result := jsonb_set(result, array[table_name], (
        select coalesce(jsonb_agg(row_data order by row_data->>id_key), '[]'::jsonb) from (
          select old as row_data from jsonb_array_elements(result->table_name) old
          where not (delta->'remove') ? (old->>id_key)
            and not exists(select 1 from jsonb_array_elements(delta->'upsert') new where new->>id_key = old->>id_key)
          union all select new from jsonb_array_elements(delta->'upsert') new
        ) rows
      ));
    end loop;
  else result := payload;
  end if;
  if result->>'format' is distinct from 'kotoba' or result->>'version' is distinct from '5' or octet_length(result::text) > 67108864 then raise exception 'Invalid or oversized snapshot'; end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  return expected_revision + 1;
end $$;
revoke all on function public.save_learning_snapshot(bigint, jsonb) from public, anon;
grant execute on function public.save_learning_snapshot(bigint, jsonb) to authenticated;


create or replace function public.save_learning_snapshot_v6(expected_revision bigint, payload jsonb)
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
  if result->>'version' in ('7', '8') then raise exception 'Update Kotoba to v0.7.0 before synchronizing' using errcode = '0A000'; end if;
  if payload->>'format' = 'kotoba-delta' then
    if result is null then raise exception 'Initial snapshot required'; end if;
    for table_name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not table_name = any(array['words','packs','examples','sessions','attempts','settings','metadata','packLearning','undoCheckpoints','corrections']) then raise exception 'Unknown table'; end if;
      id_key := case table_name when 'metadata' then 'key' when 'packLearning' then 'packId' when 'undoCheckpoints' then 'scope' else 'id' end;
      result := jsonb_set(result, array[table_name], (
        select coalesce(jsonb_agg(row_data order by row_data->>id_key), '[]'::jsonb) from (
          select old as row_data from jsonb_array_elements(result->table_name) old
          where not (delta->'remove') ? (old->>id_key)
            and not exists(select 1 from jsonb_array_elements(delta->'upsert') new where new->>id_key = old->>id_key)
          union all select new from jsonb_array_elements(delta->'upsert') new
        ) rows
      ));
    end loop;
  else
    if payload->>'version' is distinct from '6' then raise exception 'Version 6 snapshot required'; end if;
    result := payload;
  end if;
  result := jsonb_set(result, '{version}', '6'::jsonb);
  if result->>'format' is distinct from 'kotoba' or result->>'version' is distinct from '6' or octet_length(result::text) > 67108864 then raise exception 'Invalid or oversized snapshot'; end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  return expected_revision + 1;
end $$;
revoke all on function public.save_learning_snapshot_v6(bigint, jsonb) from public, anon;
grant execute on function public.save_learning_snapshot_v6(bigint, jsonb) to authenticated;

create or replace function public.save_learning_snapshot_v7(expected_revision bigint, payload jsonb)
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
  if result->>'version' = '8' then raise exception 'Update Kotoba to v0.8.0 before synchronizing' using errcode = '0A000'; end if;
  if payload->>'format' = 'kotoba-delta' then
    if result is null then raise exception 'Initial snapshot required'; end if;
    for table_name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not table_name = any(array['words','packs','examples','sessions','attempts','settings','metadata','packLearning','undoCheckpoints','corrections']) then raise exception 'Unknown table'; end if;
      id_key := case table_name when 'metadata' then 'key' when 'packLearning' then 'packId' when 'undoCheckpoints' then 'scope' else 'id' end;
      result := jsonb_set(result, array[table_name], (
        select coalesce(jsonb_agg(row_data order by row_data->>id_key), '[]'::jsonb) from (
          select old as row_data from jsonb_array_elements(result->table_name) old
          where not (delta->'remove') ? (old->>id_key)
            and not exists(select 1 from jsonb_array_elements(delta->'upsert') new where new->>id_key = old->>id_key)
          union all select new from jsonb_array_elements(delta->'upsert') new
        ) rows
      ));
    end loop;
  else
    if payload->>'version' is distinct from '7' then raise exception 'Version 7 snapshot required'; end if;
    result := payload;
  end if;
  result := jsonb_set(result, '{version}', '7'::jsonb);
  if result->>'format' is distinct from 'kotoba' or result->>'version' is distinct from '7' or octet_length(result::text) > 67108864 then raise exception 'Invalid or oversized snapshot'; end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  return expected_revision + 1;
end $$;
revoke all on function public.save_learning_snapshot_v7(bigint, jsonb) from public, anon;
grant execute on function public.save_learning_snapshot_v7(bigint, jsonb) to authenticated;

create or replace function public.save_learning_snapshot_v8(expected_revision bigint, payload jsonb)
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
    if result is null then raise exception 'Initial snapshot required'; end if;
    for table_name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not table_name = any(array['words','packs','examples','sessions','attempts','settings','metadata','packLearning','undoCheckpoints','corrections']) then raise exception 'Unknown table'; end if;
      id_key := case table_name when 'metadata' then 'key' when 'packLearning' then 'packId' when 'undoCheckpoints' then 'scope' else 'id' end;
      result := jsonb_set(result, array[table_name], (
        select coalesce(jsonb_agg(row_data order by row_data->>id_key), '[]'::jsonb) from (
          select old as row_data from jsonb_array_elements(result->table_name) old
          where not (delta->'remove') ? (old->>id_key)
            and not exists(select 1 from jsonb_array_elements(delta->'upsert') new where new->>id_key = old->>id_key)
          union all select new from jsonb_array_elements(delta->'upsert') new
        ) rows
      ));
    end loop;
  else
    if payload->>'version' is distinct from '8' then raise exception 'Version 8 snapshot required'; end if;
    result := payload;
  end if;
  result := jsonb_set(result, '{version}', '8'::jsonb);
  if result->>'format' is distinct from 'kotoba' or result->>'version' is distinct from '8' or octet_length(result::text) > 67108864 then raise exception 'Invalid or oversized snapshot'; end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  return expected_revision + 1;
end $$;
revoke all on function public.save_learning_snapshot_v8(bigint, jsonb) from public, anon;
grant execute on function public.save_learning_snapshot_v8(bigint, jsonb) to authenticated;
