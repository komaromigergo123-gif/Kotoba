-- Row-level synchronization (v0.17.7, D53; replaces the unapplied v0.17.0 draft). NOT ROLLED OUT:
-- it lives in supabase/pending so that no ordinary migration run applies it. Order, confirmation
-- and rollback: SETUP.md.
--
-- The library is stored as one row per record with the revision that last changed it. A device
-- exchanges only the records that changed, with a paginated pull and a single atomic commit.
-- Nothing changes for an account until a client that supports this commits for the first time
-- (adoption). Its format-16 snapshot stays where it is, frozen, as the copy to return to; earlier
-- clients are refused with the existing "Update Kotoba" code.
create table public.learning_row_heads (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  -- Deletions are known only since this revision; an older device compares the complete list.
  adopted bigint not null,
  format integer not null,
  live_rows bigint not null,
  bytes bigint not null,
  -- XOR of the live rows' hashes. Clients compare it with their own after every exchange.
  digest bigint not null,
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
  hash bigint not null,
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
  from public, anon, authenticated;

create function kotoba_private.require_account()
returns uuid language plpgsql stable set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception 'Account required' using errcode = '42501';
  end if;
  return uid;
end $$;
create function kotoba_private.row_hash(hash text)
returns bigint language plpgsql immutable set search_path = '' as $$
begin
  if hash is null or hash !~ '^[0-9a-f]{16}$' then
    raise exception 'Invalid row hash' using errcode = '22023';
  end if;
  return ('x' || hash)::bit(64)::bigint;
end $$;

-- An adopted account accepts no whole-library write, whichever earlier function sends it.
create function public.guard_kotoba_incremental_account()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.learning_row_heads h where h.user_id = new.user_id) then
    raise exception 'Update Kotoba to v0.17.7 before synchronizing' using errcode = '0A000';
  end if;
  return new;
end $$;
create trigger guard_kotoba_incremental_account before insert or update on public.learning_snapshots
  for each row execute function public.guard_kotoba_incremental_account();
revoke all on function public.guard_kotoba_incremental_account() from public, anon, authenticated;

-- The account's current state together with one page of its changes in (since, until], so an idle
-- check is one small request. `revision` 0 is an empty account; `rows` is null until the account
-- adopts rows. A page ends after page_rows rows or about page_bytes (at least one row).
create function public.pull_learning_rows_v177(
  since bigint, until bigint default null,
  after_revision bigint default null, after_table text default null, after_id text default null,
  page_rows integer default 2000, page_bytes integer default 2097152
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := kotoba_private.require_account();
  head public.learning_row_heads;
  result jsonb;
begin
  select * into head from public.learning_row_heads h where h.user_id = uid;
  if head.user_id is null then
    return jsonb_build_object('revision', coalesce(
      (select s.revision from public.learning_snapshots s where s.user_id = uid), 0), 'rows', null);
  end if;
  result := jsonb_build_object('revision', head.revision, 'adopted', head.adopted,
    'format', head.format, 'rows', head.live_rows, 'bytes', head.bytes,
    'digest', lpad(to_hex(head.digest), 16, '0'), 'changes', '[]'::jsonb, 'more', false);
  if since >= least(coalesce(until, head.revision), head.revision) then return result; end if;
  with candidate as (
    select r.revision, r.table_name, r.row_id, r.data, r.bytes
    from public.learning_rows r
    where r.user_id = uid and r.revision > since
      and r.revision <= least(coalesce(until, head.revision), head.revision)
      and (after_revision is null
        or (r.revision, r.table_name, r.row_id) > (after_revision, after_table, after_id))
      -- A complete list has nothing to delete.
      and (since > 0 or r.data is not null)
    order by r.revision, r.table_name, r.row_id
    limit least(greatest(page_rows, 1), 5000) + 1
  ), sized as (
    select c.*, row_number() over w as n, sum(c.bytes) over w - c.bytes as before
    from candidate c window w as (order by c.revision, c.table_name, c.row_id)
  ), page as (
    select * from sized
    where n <= least(greatest(page_rows, 1), 5000)
      and (n = 1 or before < least(greatest(page_bytes, 1), 8388608))
  )
  select result || jsonb_build_object(
    'changes', coalesce((select jsonb_agg(jsonb_build_object('t', p.table_name, 'id', p.row_id,
        'r', p.revision, 'd', p.data) order by p.n) from page p), '[]'::jsonb),
    'more', (select count(*) from sized) > (select count(*) from page))
  into result;
  return result;
end $$;

create function public.put_learning_part_v177(
  operation_id uuid, part integer, payload_text text, content_hash text
)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := kotoba_private.require_account();
begin
  if operation_id is null or part is null or payload_text is null or octet_length(payload_text) > 8388608 or part not between 0 and 255 then
    raise exception 'Invalid or oversized part' using errcode = '22023';
  end if;
  if content_hash is distinct from encode(sha256(convert_to(payload_text, 'UTF8')), 'hex') then
    raise exception 'Content hash does not match the payload' using errcode = '22023';
  end if;
  -- Serialize part replacement with commit's separate hash and payload reads.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  -- One device uploads at a time in practice; what others abandoned does not accumulate.
  delete from public.learning_upload_parts p
    where p.user_id = uid and p.operation_id <> put_learning_part_v177.operation_id
      and (p.created_at < now() - interval '1 day'
        or p.operation_id not in (select k.operation_id from public.learning_upload_parts k
          where k.user_id = uid and k.operation_id <> put_learning_part_v177.operation_id
          group by k.operation_id order by max(k.created_at) desc limit 3));
  -- The live library limit alone does not bound abandoned uploads. Count bytes across
  -- devices, excluding the part being replaced. The owner lock above covers this check.
  if (select coalesce(sum(octet_length(p.payload_text)), 0) from public.learning_upload_parts p
        where p.user_id = uid and (p.operation_id, p.part) <>
          (put_learning_part_v177.operation_id, put_learning_part_v177.part))
      + octet_length(payload_text) > 268435456 then
    raise exception 'Pending uploads exceed the staging limit' using errcode = '54000';
  end if;
  insert into public.learning_upload_parts(user_id, operation_id, part, payload_text, content_hash)
    values(uid, put_learning_part_v177.operation_id, put_learning_part_v177.part,
      put_learning_part_v177.payload_text, put_learning_part_v177.content_hash)
  on conflict on constraint learning_upload_parts_pkey do update
    set payload_text = excluded.payload_text, content_hash = excluded.content_hash,
      created_at = now();
end $$;

-- Which parts of an interrupted upload the server already holds.
create function public.learning_parts_v177(operation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := kotoba_private.require_account();
begin
  return coalesce((select jsonb_object_agg(p.part::text, p.content_hash)
    from public.learning_upload_parts p
    where p.user_id = uid and p.operation_id = learning_parts_v177.operation_id), '{}'::jsonb);
end $$;

-- Applies one operation at expected_revision, or nothing. A small one arrives as payload_text; a
-- larger one was sent in part_count parts. content_hash is the SHA-256 of the parts' hashes joined
-- by commas, so the receipt proves exactly what committed. expected_rows and expected_digest are
-- the library the client believes results: any other outcome is refused.
-- `complete` is an account's first commit in rows: the payload is its whole library.
create function public.commit_learning_rows_v177(
  expected_revision bigint, operation_id uuid, content_hash text,
  expected_rows bigint, expected_digest text,
  payload_text text default null, part_count integer default 0, complete boolean default false,
  expected_generation text default null, replace_generation boolean default false
)
returns bigint language plpgsql security definer set search_path = ''
  -- PostgREST applies this to the request. A first upload of years of history needs more than the
  -- ordinary request timeout. Verify gateway and role limits before deployment.
  set statement_timeout = '55s' as $$
declare
  uid uuid := kotoba_private.require_account();
  portable constant text[] := array['words','packs','folders','examples','sessions','attempts',
    'settings','metadata','packLearning','undoCheckpoints','corrections','studyTime'];
  head public.learning_row_heads;
  receipt public.learning_snapshot_receipts;
  current_revision bigint;
  next_revision bigint := expected_revision + 1;
  computed text;
  part_text text;
  payload jsonb;
  name text;
  delta jsonb;
  id_key text;
  stored_generation text;
  next_generation text;
  legacy_version text;
  total_rows bigint := 0;
  total_bytes bigint := 0;
  total_digest bigint := 0;
  change record;
begin
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  if expected_revision is null or expected_rows is null or replace_generation is null
      or part_count is null or operation_id is null or content_hash is null then
    raise exception 'Missing commit fields' using errcode = '22023';
  end if;
  select * into receipt from public.learning_snapshot_receipts r
    where r.user_id = uid and r.operation_id = commit_learning_rows_v177.operation_id;
  if found then
    if receipt.content_hash is distinct from commit_learning_rows_v177.content_hash then
      raise exception 'Operation ID reused with different content' using errcode = '22023';
    end if;
    return receipt.revision;
  end if;
  select * into head from public.learning_row_heads h where h.user_id = uid for update;
  if head.user_id is null then
    select s.revision, s.snapshot->>'version' into current_revision, legacy_version
      from public.learning_snapshots s where s.user_id = uid for update;
    current_revision := coalesce(current_revision, 0);
  else
    current_revision := head.revision;
    total_rows := head.live_rows;
    total_bytes := head.bytes;
    total_digest := head.digest;
  end if;
  if current_revision <> expected_revision then
    raise exception 'Revision conflict' using errcode = '40001';
  end if;
  if complete is distinct from (head.user_id is null) then
    raise exception 'A first upload must be complete, a later one must not' using errcode = '22023';
  end if;
  if legacy_version is not null and legacy_version <> '16' then
    raise exception 'Synchronize with Kotoba v0.14.7 or newer first' using errcode = '0A000';
  end if;
  if payload_text is not null then
    if octet_length(payload_text) > 8388608 or part_count <> 0 then
      raise exception 'Invalid or oversized payload' using errcode = '22023';
    end if;
    computed := encode(sha256(convert_to(
      encode(sha256(convert_to(payload_text, 'UTF8')), 'hex'), 'UTF8')), 'hex');
  else
    if part_count < 1 or (select count(*) from public.learning_upload_parts p
        where p.user_id = uid and p.operation_id = commit_learning_rows_v177.operation_id
          and p.part < part_count) <> part_count then
      raise exception 'Upload is incomplete' using errcode = '22023';
    end if;
    select encode(sha256(convert_to(string_agg(p.content_hash, ',' order by p.part), 'UTF8')), 'hex')
      into computed from public.learning_upload_parts p
      where p.user_id = uid and p.operation_id = commit_learning_rows_v177.operation_id
        and p.part < part_count;
  end if;
  if computed is distinct from commit_learning_rows_v177.content_hash then
    raise exception 'Content hash does not match the payload' using errcode = '22023';
  end if;
  select r.data->>'value' into stored_generation from public.learning_rows r
    where r.user_id = uid and r.table_name = 'metadata' and r.row_id = 'study-time-generation';

  for part_text in
    select commit_learning_rows_v177.payload_text where commit_learning_rows_v177.payload_text is not null
    union all
    (select p.payload_text from public.learning_upload_parts p
      where commit_learning_rows_v177.payload_text is null and p.user_id = uid
        and p.operation_id = commit_learning_rows_v177.operation_id and p.part < part_count
      order by p.part)
  loop
    begin
      payload := part_text::jsonb;
    exception when others then
      raise exception 'Invalid part' using errcode = '22023';
    end;
    if payload->>'format' is distinct from 'kotoba-rows'
       or jsonb_typeof(payload->'tables') is distinct from 'object'
       or (payload - 'format' - 'tables') <> '{}'::jsonb then
      raise exception 'Invalid delta' using errcode = '22023';
    end if;
    for name, delta in select key, value from jsonb_each(payload->'tables') loop
      if not name = any(portable) then
        raise exception 'Unknown table' using errcode = '22023';
      end if;
      if jsonb_typeof(delta) is distinct from 'object'
         or jsonb_typeof(delta->'remove') is distinct from 'array'
         or jsonb_typeof(delta->'hashes') is distinct from 'array'
         or jsonb_typeof(delta->'upsert') is distinct from 'array'
         or jsonb_array_length(delta->'hashes') <> jsonb_array_length(delta->'upsert')
         or (delta - 'upsert' - 'hashes' - 'remove') <> '{}'::jsonb then
        raise exception 'Invalid delta' using errcode = '22023';
      end if;
      perform kotoba_private.check_snapshot_rows(name, delta->'upsert');
      if exists(select 1 from jsonb_array_elements(delta->'remove') r
                where jsonb_typeof(r) is distinct from 'string' or r #>> '{}' = '') then
        raise exception 'Invalid % row identifier', name using errcode = '22023';
      end if;
      id_key := kotoba_private.snapshot_id_key(name);
      -- What the touched rows contributed leaves the totals, what they become joins them.
      select count(*) as rows, coalesce(sum(r.bytes), 0) as bytes, coalesce(bit_xor(r.hash), 0) as digest
        into change from public.learning_rows r
        where r.user_id = uid and r.table_name = name and r.data is not null
          and r.row_id in (select e #>> '{}' from jsonb_array_elements(delta->'remove') e
            union select e->>id_key from jsonb_array_elements(delta->'upsert') e);
      total_rows := total_rows - change.rows;
      total_bytes := total_bytes - change.bytes;
      total_digest := total_digest # change.digest;
      update public.learning_rows r set data = null, bytes = 0, hash = 0, revision = next_revision
        where r.user_id = uid and r.table_name = name and r.data is not null
          and r.row_id in (select e #>> '{}' from jsonb_array_elements(delta->'remove') e);
      with incoming as (
        insert into public.learning_rows(user_id, table_name, row_id, revision, data, bytes, hash)
          select uid, name, r.data->>id_key, next_revision, r.data, octet_length(r.data::text),
            kotoba_private.row_hash(h.hash #>> '{}')
          from jsonb_array_elements(delta->'upsert') with ordinality r(data, n)
          join jsonb_array_elements(delta->'hashes') with ordinality h(hash, n) using (n)
        on conflict (user_id, table_name, row_id) do update
          set data = excluded.data, bytes = excluded.bytes, hash = excluded.hash,
            revision = excluded.revision
        returning bytes, hash
      )
      select count(*) as rows, coalesce(sum(i.bytes), 0) as bytes, coalesce(bit_xor(i.hash), 0) as digest
        into change from incoming i;
      total_rows := total_rows + change.rows;
      total_bytes := total_bytes + change.bytes;
      total_digest := total_digest # change.digest;
    end loop;
  end loop;

  select r.data->>'value' into next_generation from public.learning_rows r
    where r.user_id = uid and r.table_name = 'metadata' and r.row_id = 'study-time-generation';
  if head.user_id is not null then
    if next_generation is distinct from stored_generation then
      if not replace_generation or expected_generation is distinct from stored_generation then
        raise exception 'Study-time generation changed without an explicit replacement'
          using errcode = '22023';
      end if;
    elsif replace_generation then
      raise exception 'Study-time replacement must carry a new generation' using errcode = '22023';
    end if;
  end if;
  if total_rows <> expected_rows or total_digest <> kotoba_private.row_hash(expected_digest) then
    raise exception 'The resulting library is not the one expected' using errcode = 'P0409';
  end if;
  -- The free plan holds 500 MB for everything, indexes and the frozen snapshot included.
  if total_bytes > 201326592 then
    raise exception 'Library exceeds the account limit' using errcode = '54000';
  end if;
  if not exists(select 1 from public.learning_rows r
      where r.user_id = uid and r.table_name = 'settings' and r.data is not null) then
    raise exception 'Missing settings table' using errcode = '22023';
  end if;
  insert into public.learning_row_heads(user_id, revision, adopted, format, live_rows, bytes, digest)
    values(uid, next_revision, next_revision, 16, total_rows, total_bytes, total_digest)
  on conflict (user_id) do update set revision = excluded.revision, live_rows = excluded.live_rows,
    bytes = excluded.bytes, digest = excluded.digest, updated_at = now();
  insert into public.learning_snapshot_receipts(user_id, operation_id, revision, content_hash)
    values(uid, commit_learning_rows_v177.operation_id, next_revision,
      commit_learning_rows_v177.content_hash);
  delete from public.learning_snapshot_receipts r where r.user_id = uid and r.revision <= next_revision - 64;
  delete from public.learning_upload_parts p
    where p.user_id = uid and p.operation_id = commit_learning_rows_v177.operation_id;
  return next_revision;
end $$;

revoke all on function kotoba_private.require_account(), kotoba_private.row_hash(text)
  from public, anon, authenticated;
revoke all on function
  public.pull_learning_rows_v177(bigint, bigint, bigint, text, text, integer, integer),
  public.put_learning_part_v177(uuid, integer, text, text),
  public.learning_parts_v177(uuid),
  public.commit_learning_rows_v177(bigint, uuid, text, bigint, text, text, integer, boolean, text, boolean)
  from public, anon;
grant execute on function
  public.pull_learning_rows_v177(bigint, bigint, bigint, text, text, integer, integer),
  public.put_learning_part_v177(uuid, integer, text, text),
  public.learning_parts_v177(uuid),
  public.commit_learning_rows_v177(bigint, uuid, text, bigint, text, text, integer, boolean, text, boolean)
  to authenticated;
-- PostgREST learns the new functions at once.
notify pgrst, 'reload schema';
