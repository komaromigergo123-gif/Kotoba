-- Invitations and account deletion (issue #22, decision 81). NOT ROLLED OUT: Kotoba stays private
-- and the live project is unchanged. Prerequisites: SETUP.md.
--
-- An invitation belongs to one email address, stored only as a hash. Sign-ups are checked by the
-- "Before User Created" auth hook, so with sign-ups enabled only an invited address can register.
create table kotoba_private.account_owners (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table kotoba_private.invitations (
  id uuid primary key default gen_random_uuid(),
  email_hash text not null unique check (email_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
revoke all on kotoba_private.account_owners, kotoba_private.invitations from public, anon, authenticated;

create function kotoba_private.email_hash(email text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(lower(btrim(email)), 'UTF8')), 'hex');
$$;
revoke all on function kotoba_private.email_hash(text) from public, anon, authenticated;

create function public.create_invitation(email text, valid_days integer default 7)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  result uuid;
begin
  if uid is null or not exists(select 1 from kotoba_private.account_owners o where o.user_id = uid) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if email is null or btrim(email) !~ '^[^@\s]+@[^@\s]+$' or valid_days not between 1 and 30 then
    raise exception 'Invalid invitation';
  end if;
  if (select count(*) from kotoba_private.invitations i where i.revoked_at is null
      and i.expires_at > now()) >= 20 then
    raise exception 'Too many open invitations';
  end if;
  insert into kotoba_private.invitations(email_hash, invited_by, expires_at)
    values(kotoba_private.email_hash(email), uid, now() + make_interval(days => valid_days))
  on conflict (email_hash) do update set invited_by = excluded.invited_by,
    expires_at = excluded.expires_at, revoked_at = null, created_at = now()
  returning id into result;
  return result;
end $$;
create function public.revoke_invitation(invitation_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null
     or not exists(select 1 from kotoba_private.account_owners o where o.user_id = auth.uid()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update kotoba_private.invitations set revoked_at = now()
    where id = invitation_id and revoked_at is null;
  return found;
end $$;

-- The auth server calls this before it creates any user. The same answer covers an unknown,
-- expired and revoked invitation, so it reveals nothing about who was invited.
create function public.require_invitation(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(event->'user'->>'is_anonymous', 'false') = 'false'
     and exists(select 1 from kotoba_private.invitations i
       where i.email_hash = kotoba_private.email_hash(event->'user'->>'email')
         and i.revoked_at is null and i.expires_at > now()) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403,
    'message', 'An invitation is needed to create an account.'));
end $$;

-- Deletes the signed-in account and everything stored for it. It needs a sign-in from the last
-- ten minutes, so an unattended session cannot be used, and the exact confirmation text.
create function public.delete_own_account(confirmation text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  signed_in numeric;
begin
  if uid is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'false' then
    raise exception 'Account required' using errcode = '42501';
  end if;
  if confirmation is distinct from 'DELETE ACCOUNT' then
    raise exception 'Confirmation required' using errcode = '22023';
  end if;
  select max((entry->>'timestamp')::numeric) into signed_in
    from jsonb_array_elements(coalesce(auth.jwt()->'amr', '[]'::jsonb)) entry
    where entry->>'method' = 'password';
  if signed_in is null or signed_in < extract(epoch from now()) - 600 then
    raise exception 'Sign in again before deleting the account' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  delete from public.audio_usage where bucket like uid::text || ':%';
  -- Snapshots, receipts, rows and uploads are removed with the user (on delete cascade).
  delete from auth.users where id = uid;
end $$;

revoke all on function public.create_invitation(text, integer) from public, anon;
revoke all on function public.revoke_invitation(uuid) from public, anon;
revoke all on function public.require_invitation(jsonb) from public, anon, authenticated;
revoke all on function public.delete_own_account(text) from public, anon;
grant execute on function public.create_invitation(text, integer) to authenticated;
grant execute on function public.revoke_invitation(uuid) to authenticated;
grant execute on function public.delete_own_account(text) to authenticated;
do $$ begin
  if exists(select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function public.require_invitation(jsonb) to supabase_auth_admin;
  end if;
end $$;
