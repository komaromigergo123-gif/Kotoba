-- Personal learning snapshots. No client writes except the atomic revision RPC.
create table public.learning_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  snapshot jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.learning_snapshots enable row level security;
create policy own_snapshot on public.learning_snapshots for select to authenticated
using (user_id = (select auth.uid()) and coalesce((select auth.jwt()->>'is_anonymous'), 'false') = 'false');
revoke all on public.learning_snapshots from anon, authenticated;
grant select on public.learning_snapshots to authenticated;

create function public.save_learning_snapshot(expected_revision bigint, payload jsonb)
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
  else result := payload;
  end if;
  if result->>'format' is distinct from 'kotoba' or result->>'version' is distinct from '5' or octet_length(result::text) > 67108864 then raise exception 'Invalid or oversized snapshot'; end if;
  insert into public.learning_snapshots(user_id, revision, snapshot) values(uid, expected_revision + 1, result)
  on conflict(user_id) do update set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  return expected_revision + 1;
end $$;
revoke all on function public.save_learning_snapshot(bigint, jsonb) from public, anon;
grant execute on function public.save_learning_snapshot(bigint, jsonb) to authenticated;

-- Quotas reserve before Azure requests, including failures; atomic across function instances.
create table public.audio_usage (bucket text primary key, calls integer not null, characters integer not null);
alter table public.audio_usage enable row level security;
revoke all on public.audio_usage from anon, authenticated;
create function public.reserve_japanese_audio(characters integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); minute_key text; month_key text; project_key text; key text;
begin
  if uid is null or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false' then raise exception 'Account required' using errcode = '42501'; end if;
  if characters < 1 or characters > 500 then raise exception 'Invalid length'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kotoba-audio-quota',0));
  minute_key := uid::text || ':minute:' || to_char(now() at time zone 'UTC','YYYYMMDDHH24MI');
  month_key := uid::text || ':month:' || to_char(now() at time zone 'UTC','YYYYMM');
  project_key := 'project:month:' || to_char(now() at time zone 'UTC','YYYYMM');
  if exists(select 1 from public.audio_usage where (bucket = minute_key and calls >= 20)
    or (bucket = month_key and audio_usage.characters + reserve_japanese_audio.characters > 100000)
    or (bucket = project_key and audio_usage.characters + reserve_japanese_audio.characters > 200000)) then return false; end if;
  foreach key in array array[minute_key,month_key,project_key] loop
    insert into public.audio_usage values(key,1,characters) on conflict(bucket) do update
      set calls = audio_usage.calls + 1, characters = audio_usage.characters + excluded.characters;
  end loop;
  -- Minute buckets are disposable; month totals are retained.
  delete from public.audio_usage where bucket like '%:minute:%' and bucket < uid::text || ':minute:' || to_char((now() - interval '2 days') at time zone 'UTC','YYYYMMDDHH24MI') and bucket like uid::text || ':%';
  return true;
end $$;
revoke all on function public.reserve_japanese_audio(integer) from public, anon;
grant execute on function public.reserve_japanese_audio(integer) to authenticated;
