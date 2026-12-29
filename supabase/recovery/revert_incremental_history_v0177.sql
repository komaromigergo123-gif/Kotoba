-- Returns every adopted account to its format-16 snapshot at its current revision, then removes the
-- incremental tables and functions. Run as one transaction. The snapshot advances by one revision,
-- so every device compares its library with it. It refuses, changing nothing, when a library no
-- longer fits the snapshot limit (48 MiB, what clients accept): that account cannot go back.
set local statement_timeout = '5min';
do $$
declare
  account record;
  portable constant text[] := array['words','packs','folders','examples','sessions','attempts',
    'settings','metadata','packLearning','undoCheckpoints','corrections','studyTime'];
  name text;
  result jsonb;
begin
  lock table public.learning_snapshots, public.learning_row_heads, public.learning_rows
    in share row exclusive mode;
  drop trigger guard_kotoba_incremental_account on public.learning_snapshots;
  for account in select * from public.learning_row_heads loop
    result := jsonb_build_object('format', 'kotoba', 'version', account.format, 'exportedAt', '');
    foreach name in array portable loop
      result := jsonb_set(result, array[name], (
        select coalesce(jsonb_agg(r.data order by r.row_id), '[]'::jsonb) from public.learning_rows r
        where r.user_id = account.user_id and r.table_name = name and r.data is not null));
    end loop;
    perform kotoba_private.check_snapshot_envelope(result);
    if octet_length(result::text) > 50331648 then
      raise exception 'An account no longer fits the snapshot limit; keep the incremental tables';
    end if;
    insert into public.learning_snapshots(user_id, revision, snapshot)
      values(account.user_id, account.revision + 1, result)
    on conflict (user_id) do update
      set revision = excluded.revision, snapshot = excluded.snapshot, updated_at = now();
  end loop;
end $$;
drop function public.guard_kotoba_incremental_account();
drop function public.commit_learning_rows_v177(bigint, uuid, text, bigint, text, text, integer, boolean, text, boolean);
drop function public.learning_parts_v177(uuid);
drop function public.put_learning_part_v177(uuid, integer, text, text);
drop function public.pull_learning_rows_v177(bigint, bigint, bigint, text, text, integer, integer);
drop function kotoba_private.require_account();
drop function kotoba_private.row_hash(text);
drop table public.learning_upload_parts, public.learning_rows, public.learning_row_heads;
notify pgrst, 'reload schema';
