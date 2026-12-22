-- Incremental history synchronization (issue #22, decision 65). NOT ROLLED OUT: it lives in
-- supabase/pending so that no ordinary migration run applies it. Prerequisites and order: SETUP.md.
--
-- The library is stored as one row per record with the revision that last changed it, so a device
-- downloads only what changed since its own revision and an upload never rewrites the library.
-- Nothing changes for an account until a client that supports this commits for the first time
-- (adoption): its format-16 snapshot is then split into rows at the same revision, and earlier
-- clients are refused with the existing "Update Kotoba" code. Their snapshot stays readable.
create table public.learning_row_heads (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  format integer not null,
  live_rows bigint not null,
  bytes bigint not null,
  updated_at timestamptz not null default now()
);
create table public.learning_rows (
  user_id uuid not null references auth.users(id) on delete cascade,
  table_name text not null,
  row_id text not null,
  revision bigint not null,
  -- Null marks a deleted row, so a device that was away learns of the deletion.
  data jsonb,
  bytes integer not null,
  primary key (user_id, table_name, row_id)
);
create index learning_rows_changes on public.learning_rows (user_id, revision, table_name, row_id);
-- Parts of an upload that is not committed yet. An interrupted upload continues with the missing
-- parts; nothing of it is visible to any device before the commit.
create table public.learning_upload_parts (
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  part integer not null check (part between 0 and 255),
  payload_text text not null,
  content_hash text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, operation_id, part)
);
alter table public.learning_row_heads enable row level security;
alter table public.learning_rows enable row level security;
alter table public.learning_upload_parts enable row level security;
-- No policies: every access goes through the owner-checked functions below.
revoke all on public.learning_row_heads, public.learning_rows, public.learning_upload_parts
  from anon, authenticated;

create function kotoba_private.require_account()
returns uuid language plpgsql stable set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception 'Account required' using errcode = '42501';
  end if;
  return uid;
end $$;

-- An adopted account accepts no whole-library write, whichever earlier function sends it.
create function public.guard_kotoba_incremental_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.learning_row_heads h where h.user_id = new.user_id) then
    raise exception 'Update Kotoba to v0.17.0 before synchronizing' using errcode = '0A000';
  end if;
  return new;
end $$;
create trigger guard_kotoba_incremental_account before insert or update on public.learning_snapshots
  for each row execute function public.guard_kotoba_incremental_account();
revoke all on function public.guard_kotoba_incremental_account() from public, anon, authenticated;

-- The current revision with what a complete download must contain, or null before adoption.
create function public.learning_head_v17()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := kotoba_private.require_account();
begin
  return (select jsonb_build_object('revision', revision, 'format', format, 'rows', live_rows,
      'bytes', bytes)
    from public.learning_row_heads where user_id = uid);
end $$;

-- One page of changes in (since, until], ordered by revision and row, continuing after a cursor.
-- A page ends after page_rows rows or about page_bytes, whichever comes first (at least one row).
create function public.pull_learning_rows_v17(
  since bigint, until bigint,
  after_revision bigint default null, after_table text default null, after_id text default null,
  page_rows integer default 2000, page_bytes integer default 4194304
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := kotoba_private.require_account();
  result jsonb;
begin
  with candidate as (
    select r.revision, r.table_name, r.row_id, r.data, r.bytes
    from public.learning_rows r
    where r.user_id = uid and r.revision > since and r.revision <= until
      and (after_revision is null
        or (r.revision, r.table_name, r.row_id) > (after_revision, after_table, after_id))
      -- A first download has nothing to delete.
      and (since > 0 or r.data is not null)
    order by r.revision, r.table_name, r.row_id
    limit least(greatest(page_rows, 1), 5000) + 1
  ), sized as (
    select c.*, row_number() over w as n, sum(c.bytes) over w - c.bytes as before
    from candidate c window w as (order by c.revision, c.table_name, c.row_id)
  ), page as (
    select * from sized
    where n <= least(greatest(page_rows, 1), 5000) and (n = 1 or before < page_bytes)
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(jsonb_build_object('t', p.table_name, 'id', p.row_id,
        'r', p.revision, 'd', p.data) order by p.n) from page p), '[]'::jsonb),
    'more', (select count(*) from sized) > (select count(*) from page))
  into result;
  return result;
end $$;

create function public.put_learning_part_v17(
  operation_id uuid, part integer, payload_text text, content_hash text
)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := kotoba_private.require_account();
begin
  if payload_text is null or octet_length(payload_text) > 8388608 or part not between 0 and 255 then
    raise exception 'Invalid or oversized part';
  end if;
  if content_hash is distinct from encode(sha256(convert_to(payload_text, 'UTF8')), 'hex') then
    raise exception 'Content hash does not match the payload' using errcode = '22023';
  end if;
  -- Abandoned uploads do not accumulate.
  delete from public.learning_upload_parts p
    where p.user_id = uid and p.operation_id <> put_learning_part_v17.operation_id
      and p.created_at < now() - interval '1 day';
  if (select count(distinct p.operation_id) from public.learning_upload_parts p
      where p.user_id = uid and p.operation_id <> put_learning_part_v17.operation_id) >= 4 then
    raise exception 'Too many unfinished uploads' using errcode = '53400';
  end if;
  insert into public.learning_upload_parts(user_id, operation_id, part, payload_text, content_hash)
    values(uid, put_learning_part_v17.operation_id, put_learning_part_v17.part,
      put_learning_part_v17.payload_text, put_learning_part_v17.content_hash)
  on conflict on constraint learning_upload_parts_pkey do update
    set payload_text = excluded.payload_text, content_hash = excluded.content_hash,
      created_at = now();
end $$;

-- Which parts of an interrupted upload the server already holds.
create function public.learning_parts_v17(operation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := kotoba_private.require_account();
begin
  return coalesce((select jsonb_object_agg(p.part::text, p.content_hash)
    from public.learning_upload_parts p
    where p.user_id = uid and p.operation_id = learning_parts_v17.operation_id), '{}'::jsonb);
end $$;

-- Applies every part of one operation at expected_revision, or nothing. content_hash is the
-- SHA-256 of the parts' hashes joined by commas, so the receipt proves exactly what committed.
create function public.commit_learning_changes_v17(
  expected_revision bigint, operation_id uuid, part_count integer, content_hash text,
  expected_generation text default null, replace_generation boolean default false
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := kotoba_private.require_account();
  portable constant text[] := array['words','packs','folders','examples','sessions','attempts',
    'settings','metadata','packLearning','undoCheckpoints','corrections','studyTime'];
  head public.learning_row_heads;
  legacy public.learning_snapshots;
  receipt public.learning_snapshot_receipts;
  current_revision bigint;
  next_revision bigint := expected_revision + 1;
  parts integer;
  computed text;
  part_text text;
  payload jsonb;
  name text;
  delta jsonb;
  id_key text;
  stored_generation text;
  next_generation text;
  total_rows bigint;
  total_bytes bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  select * into receipt from public.learning_snapshot_receipts r
    where r.user_id = uid and r.operation_id = commit_learning_changes_v17.operation_id;
  if found then
    if receipt.content_hash is distinct from commit_learning_changes_v17.content_hash then
      raise exception 'Operation ID reused with different content' using errcode = '22023';
    end if;
    return receipt.revision;
  end if;
  select * into head from public.learning_row_heads h where h.user_id = uid for update;
  if head.user_id is null then
    select * into legacy from public.learning_snapshots s where s.user_id = uid for update;
  end if;
  current_revision := coalesce(head.revision, legacy.revision, 0);
  if current_revision <> expected_revision then
    raise exception 'Revision conflict' using errcode = '40001';
  end if;
  select count(*), encode(sha256(convert_to(string_agg(p.content_hash, ',' order by p.part), 'UTF8')), 'hex')
    into parts, computed from public.learning_upload_parts p
    where p.user_id = uid and p.operation_id = commit_learning_changes_v17.operation_id
      and p.part < part_count;
  if part_count < 1 or parts <> part_count then
    raise exception 'Upload is incomplete' using errcode = '22023';
  end if;
  if computed is distinct from commit_learning_changes_v17.content_hash then
    raise exception 'Content hash does not match the payload' using errcode = '22023';
  end if;

  -- Adoption: the acknowledged snapshot becomes rows at its own revision, inside this commit.
  if legacy.user_id is not null then
    if legacy.snapshot->>'version' is distinct from '16' then
      raise exception 'Synchronize with Kotoba v0.14.7 or newer first' using errcode = '0A000';
    end if;
    foreach name in array portable loop
      id_key := kotoba_private.snapshot_id_key(name);
      insert into public.learning_rows(user_id, table_name, row_id, revision, data, bytes)
        select uid, name, r->>id_key, legacy.revision, r, octet_length(r::text)
        from jsonb_array_elements(coalesce(legacy.snapshot->name, '[]'::jsonb)) r;
    end loop;
  end if;
  select r.data->>'value' into stored_generation from public.learning_rows r
    where r.user_id = uid and r.table_name = 'metadata' and r.row_id = 'study-time-generation';

  for part_text in select p.payload_text from public.learning_upload_parts p
      where p.user_id = uid and p.operation_id = commit_learning_changes_v17.operation_id
      order by p.part loop
    begin
      payload := part_text::jsonb;
    exception when others then
      raise exception 'Invalid part';
    end;
    if payload->>'format' is distinct from 'kotoba-delta'
       or jsonb_typeof(payload->'tables') is distinct from 'object'
       or (payload - 'format' - 'tables') <> '{}'::jsonb then
      raise exception 'Invalid delta';
    end if;
    for name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not name = any(portable) then raise exception 'Unknown table'; end if;
      if jsonb_typeof(delta) is distinct from 'object' or jsonb_typeof(delta->'remove') is distinct from 'array'
         or (delta - 'upsert' - 'remove') <> '{}'::jsonb then
        raise exception 'Invalid delta';
      end if;
      perform kotoba_private.check_snapshot_rows(name, delta->'upsert');
      if exists(select 1 from jsonb_array_elements(delta->'remove') r
                where jsonb_typeof(r) is distinct from 'string' or r #>> '{}' = '') then
        raise exception 'Invalid % row identifier', name;
      end if;
      id_key := kotoba_private.snapshot_id_key(name);
      update public.learning_rows r set data = null, bytes = 0, revision = next_revision
        where r.user_id = uid and r.table_name = name and r.data is not null
          and (delta->'remove') ? r.row_id;
      insert into public.learning_rows(user_id, table_name, row_id, revision, data, bytes)
        select uid, name, r->>id_key, next_revision, r, octet_length(r::text)
        from jsonb_array_elements(delta->'upsert') r
      on conflict (user_id, table_name, row_id) do update
        set data = excluded.data, bytes = excluded.bytes, revision = excluded.revision;
    end loop;
  end loop;

  select r.data->>'value' into next_generation from public.learning_rows r
    where r.user_id = uid and r.table_name = 'metadata' and r.row_id = 'study-time-generation';
  if current_revision > 0 then
    if next_generation is distinct from stored_generation then
      if not replace_generation or expected_generation is distinct from stored_generation then
        raise exception 'Study-time generation changed without an explicit replacement';
      end if;
    elsif replace_generation then
      raise exception 'Study-time replacement must carry a new generation';
    end if;
  end if;
  select count(*), coalesce(sum(r.bytes), 0) into total_rows, total_bytes
    from public.learning_rows r where r.user_id = uid and r.data is not null;
  if total_bytes > 268435456 then
    raise exception 'Library exceeds the account limit' using errcode = '54000';
  end if;
  if not exists(select 1 from public.learning_rows r
      where r.user_id = uid and r.table_name = 'settings' and r.data is not null) then
    raise exception 'Missing settings table';
  end if;
  insert into public.learning_row_heads(user_id, revision, format, live_rows, bytes)
    values(uid, next_revision, 16, total_rows, total_bytes)
  on conflict (user_id) do update set revision = excluded.revision, format = excluded.format,
    live_rows = excluded.live_rows, bytes = excluded.bytes, updated_at = now();
  insert into public.learning_snapshot_receipts(user_id, operation_id, revision, content_hash)
    values(uid, commit_learning_changes_v17.operation_id, next_revision,
      commit_learning_changes_v17.content_hash);
  delete from public.learning_snapshot_receipts r where r.user_id = uid and r.operation_id not in (
    select k.operation_id from public.learning_snapshot_receipts k where k.user_id = uid
    order by k.revision desc limit 64);
  delete from public.learning_upload_parts p where p.user_id = uid;
  return next_revision;
end $$;

revoke all on function kotoba_private.require_account() from public, anon, authenticated;
revoke all on function public.learning_head_v17() from public, anon;
revoke all on function public.pull_learning_rows_v17(bigint, bigint, bigint, text, text, integer, integer) from public, anon;
revoke all on function public.put_learning_part_v17(uuid, integer, text, text) from public, anon;
revoke all on function public.learning_parts_v17(uuid) from public, anon;
revoke all on function public.commit_learning_changes_v17(bigint, uuid, integer, text, text, boolean) from public, anon;
grant execute on function public.learning_head_v17() to authenticated;
grant execute on function public.pull_learning_rows_v17(bigint, bigint, bigint, text, text, integer, integer) to authenticated;
grant execute on function public.put_learning_part_v17(uuid, integer, text, text) to authenticated;
grant execute on function public.learning_parts_v17(uuid) to authenticated;
grant execute on function public.commit_learning_changes_v17(bigint, uuid, integer, text, text, boolean) to authenticated;
