-- DEV-001 assignment 1 (performance): the account's own standing in one read.
--
-- A signed-in page resolved who the account is by reading, one stage after the other, the account's User row and then
-- its Client, Attorney and Staff profile rows (two and then three requests, each a round trip, repeated by each of the
-- three identity sources of a render). This function returns the same rows in one call: the User row keyed by the
-- caller's Auth id and the profile rows keyed by the User row it names, each limited to two rows so that a duplicate
-- stays detectable, with exactly the columns the application read before.
--
-- It is security invoker: every row is read as the caller, under the same row level security policies as the direct
-- reads it replaces, and nothing is added to what a caller may see. It reads only through auth.uid(): with no signed-in
-- caller it returns no row at all. It is executable by authenticated only. Nothing is written.

create or replace function public.account_identity_standing()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
  with own as materialized (
    select u.id, u.auth_user_id, u.display_name, u.account_state
    from public.users as u
    where auth.uid() is not null
      and u.auth_user_id = auth.uid()
    order by u.id
    limit 2
  )
  select jsonb_build_object(
    'users',
    coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from own as o), '[]'::jsonb),
    'staff',
    coalesce((
      select jsonb_agg(to_jsonb(s) order by s.id)
      from (
        select p.id, p.user_id, p.staff_state
        from public.staff_profiles as p
        where p.user_id in (select o.id from own as o)
        order by p.id
        limit 2
      ) as s
    ), '[]'::jsonb),
    'attorney',
    coalesce((
      select jsonb_agg(to_jsonb(a) order by a.id)
      from (
        select p.id, p.user_id, p.profile_state
        from public.attorney_profiles as p
        where p.user_id in (select o.id from own as o)
        order by p.id
        limit 2
      ) as a
    ), '[]'::jsonb),
    'client',
    coalesce((
      select jsonb_agg(to_jsonb(c) order by c.id)
      from (
        select p.id, p.user_id
        from public.client_profiles as p
        where p.user_id in (select o.id from own as o)
        order by p.id
        limit 2
      ) as c
    ), '[]'::jsonb)
  );
$function$;

revoke all on function public.account_identity_standing() from public, anon, authenticated, service_role;
grant execute on function public.account_identity_standing() to authenticated;

comment on function public.account_identity_standing() is
  'DEV-001 assignment 1: the caller''s own User row and its Client, Attorney and Staff profile rows (identity columns only, at most two rows each), read as the caller under row level security. Returns nothing for a caller who is not signed in.';
