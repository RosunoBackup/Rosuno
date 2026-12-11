-- DEV-001 (owner directive 2026-12-11): an attorney chooses what to offer: Talk Now only, scheduled consultations only,
-- or both. The choice is stored once per attorney (offering_mode, default 'both', so every existing attorney is
-- unchanged). Talk Now only needs no weekly hours to go live and publishes no scheduled availability; scheduled only
-- does not turn Talk Now on. Nothing else changes: the three replaced functions keep their signatures, results,
-- locks and privileges (create or replace), and the new command follows the preparation rules of
-- attorney_set_scheduling_settings (single-factor allowed while preparing, audited). Scheduled availability that
-- satisfies readiness is any current availability: a recurring weekly rule that has not ended or a one-time date still
-- ahead, so individual dates alone are enough and weekly hours are optional.

alter table public.attorney_scheduling_settings
  add column offering_mode text not null default 'both'
  constraint attorney_scheduling_settings_offering_mode_check
  check (offering_mode in ('both', 'talk_now', 'scheduled'));

create function public.attorney_set_offering_mode(p_mode text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '3s'
as $function$
declare
  v_profile public.attorney_profiles;
  v_before text;
  v_now timestamptz := clock_timestamp();
begin
  if p_mode is null or p_mode not in ('both', 'talk_now', 'scheduled') then
    return 'invalid';
  end if;
  v_profile := public.lock_current_attorney_profile_preactivation(true, 'preparation');
  if v_profile.id is null or v_profile.profile_state in ('suspended', 'removed') then
    return 'denied';
  end if;
  select s.offering_mode into v_before
  from public.attorney_scheduling_settings as s where s.attorney_id = v_profile.id for update;
  if found and v_before = p_mode then
    return 'unchanged';
  end if;
  if not found and p_mode = 'both' then
    return 'unchanged';
  end if;
  insert into public.attorney_scheduling_settings (attorney_id, offering_mode, updated_at)
  values (v_profile.id, p_mode, v_now)
  on conflict (attorney_id) do update set offering_mode = excluded.offering_mode, updated_at = excluded.updated_at;
  if p_mode = 'scheduled' then
    update public.instant_availability_intents as i
    set revoked_at = v_now
    where i.attorney_id = v_profile.id and i.revoked_at is null;
  end if;
  perform public.scheduling_audit(
    v_profile.user_id, 'attorney', 'attorney_offering_mode.set', 'attorney_profile', v_profile.id,
    jsonb_build_object('offering_mode', coalesce(v_before, 'both')),
    jsonb_build_object('offering_mode', p_mode),
    null
  );
  return 'applied';
end;
$function$;

revoke all on function public.attorney_set_offering_mode(text) from public, anon, authenticated, service_role;
grant execute on function public.attorney_set_offering_mode(text) to authenticated;

comment on function public.attorney_set_offering_mode(text) is
  'DEV-001 (authenticated; single-factor allowed while preparing): the attorney''s own choice of what to offer: both, talk_now or scheduled. Talk Now only needs no weekly hours and publishes no scheduled availability; scheduled only does not take Talk Now. Audited. Outcomes: applied, unchanged, invalid, denied.';

create function public.attorney_offering_mode()
returns table (offering_mode text)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '3s'
as $function$
declare
  v_profile public.attorney_profiles;
begin
  v_profile := public.lock_current_attorney_profile_preactivation(false, 'preparation');
  if v_profile.id is null then
    return;
  end if;
  return query select coalesce(
    (select s.offering_mode from public.attorney_scheduling_settings as s where s.attorney_id = v_profile.id),
    'both'
  );
end;
$function$;

revoke all on function public.attorney_offering_mode() from public, anon, authenticated, service_role;
grant execute on function public.attorney_offering_mode() to authenticated;

comment on function public.attorney_offering_mode() is
  'DEV-001 (authenticated; single-factor allowed while preparing): the attorney''s own choice of what to offer: both, talk_now or scheduled; one row, both when none is recorded; no row for a caller with no Attorney Profile in the preparation scope.';

create or replace function public.scheduling_offered_windows(
  p_attorney uuid,
  p_jurisdiction uuid,
  p_limit integer,
  p_except_consultation uuid
)
returns table (window_start timestamptz, window_end timestamptz, policy_version_id uuid)
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
#variable_conflict use_column
declare
  v_now timestamptz := clock_timestamp();
  v_outcome text;
  v_policy uuid;
  v_parameters jsonb;
  v_from timestamptz;
  v_to timestamptz;
  -- DEV-001 release 6 staging fixes (P4): the effective notice.
  v_notice integer;
begin
  -- DEV-001 release 6: at most 1000 windows (was 20), for the public booking start times.
  if p_attorney is null or p_jurisdiction is null or p_limit is null or p_limit not between 1 and 1000 then
    return;
  end if;
  -- DEV-001: an attorney who offers Talk Now only publishes no scheduled availability.
  if exists (
    select 1 from public.attorney_scheduling_settings as s
    where s.attorney_id = p_attorney and s.offering_mode = 'talk_now'
  ) then
    return;
  end if;
  select p.outcome, p.policy_version_id, p.parameters
  into v_outcome, v_policy, v_parameters
  from public.scheduling_policy('scheduling', p_jurisdiction, v_now) as p;
  if v_outcome is distinct from 'selected' then
    return;
  end if;
  -- DEV-001 release 6 staging fixes (P4): the effective minimum notice (a malformed P4 key offers nothing).
  select b.notice_s into v_notice
  from public.scheduling_attorney_buffers(p_attorney, p_jurisdiction, v_now) as b
  where b.outcome = 'selected';
  if v_notice is null then
    return;
  end if;
  v_from := v_now + make_interval(secs => v_notice);
  -- DEV-001 release 6 staging fixes (owner decision of 2026-12-07): the booking horizon (14 days when unset).
  v_to := public.scheduling_booking_horizon_end(p_attorney, p_jurisdiction, v_now);
  if v_from >= v_to then
    return;
  end if;
  return query
  with offered as (
    select range_agg(tstzrange(greatest(w.window_start, v_from), least(w.window_end, v_to), '[)')) as ranges
    from public.scheduling_expand_availability(
      p_attorney,
      (v_now at time zone 'UTC')::date - 1,
      (v_to at time zone 'UTC')::date + 1
    ) as w
    where w.window_end > v_from
      and w.window_start < v_to
  ),
  busy as (
    select range_agg(tstzrange(x.s, x.e, '[)')) as ranges
    from (
      select b.starts_at as s, b.ends_at as e
      from public.blackouts as b
      where b.attorney_id = p_attorney
        and b.starts_at < v_to
        and b.ends_at > v_from
      -- DEV-001 release 6 staging fixes (P4): every commitment's protected time (active Holds, confirmed Bookings,
      -- live or accepted Talk Now Consultations, with their buffers; bare intervals when no buffer is set).
      union all
      select i.protected_from, i.protected_to
      -- DEV-001 release 6 staging fixes (P3): one Consultation excepted.
      from public.scheduling_protected_intervals(p_attorney, v_from, v_to, null, p_except_consultation) as i
    ) as x
  ),
  open_parts as (
    select f.segment
    from offered
    cross join busy
    cross join lateral unnest(
      coalesce(offered.ranges, '{}'::tstzmultirange) - coalesce(busy.ranges, '{}'::tstzmultirange)
    ) as f(segment)
    where not isempty(f.segment)
  )
  select lower(o.segment), upper(o.segment), v_policy
  from open_parts as o
  order by lower(o.segment)
  limit p_limit;
end;
$function$;

create or replace function public.attorney_marketplace_requirements(p_attorney uuid)
returns table (
  two_step_enrolled boolean,
  name_presentable boolean,
  listable_jurisdictions uuid[],
  current_offers integer,
  weekly_rules integer,
  ready boolean
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
  with me as (
    select p.id, p.profile_state, p.display_name, u.account_state, u.mfa_enrolled_at
    from public.attorney_profiles as p
    join public.users as u on u.id = p.user_id
    where p.id = p_attorney
  ),
  licensed as (
    select l.jurisdiction_id
    from public.licenses as l
    where l.attorney_id = p_attorney
    group by l.jurisdiction_id
    order by l.jurisdiction_id
    limit 20
  ),
  listable as (
    select coalesce(array_agg(x.jurisdiction_id order by x.jurisdiction_id), array[]::uuid[]) as ids
    from licensed as x
    where public.discovery_attorney_listable(p_attorney, x.jurisdiction_id)
  ),
  counted as (
    select
      (
        select count(*)::integer
        from (
          select 1
          from public.attorney_consultation_offers as o
          where o.attorney_id = p_attorney
            and o.withdrawn_at is null
          limit 100
        ) as c
      ) as offers,
      (
        select count(*)::integer
        from (
          select 1
          from public.availability_rules as r
          where r.attorney_id = p_attorney
            and r.active
            and (
              (r.rule_kind = 'recurring'
               and (r.effective_until is null
                    or r.effective_until >= (clock_timestamp() at time zone 'UTC')::date))
              or (r.rule_kind = 'one_time'
                  and r.specific_date >= (clock_timestamp() at time zone 'UTC')::date - 1)
            )
          limit 100
        ) as c
      ) as rules,
      coalesce((
        select s.offering_mode = 'talk_now'
        from public.attorney_scheduling_settings as s
        where s.attorney_id = p_attorney
      ), false) as talk_now_only
  )
  select
    me.mfa_enrolled_at is not null,
    public.discovery_presentable_text(me.display_name) is not null,
    listable.ids,
    counted.offers,
    counted.rules,
    me.profile_state = 'approved'
      and me.account_state = 'active'
      and me.mfa_enrolled_at is not null
      and public.discovery_presentable_text(me.display_name) is not null
      and cardinality(listable.ids) > 0
      and counted.offers > 0
      and (counted.rules > 0 or counted.talk_now_only)
  from me
  cross join listable
  cross join counted;
$function$;

create or replace function public.attorney_set_instant_intent(p_enabled boolean)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '3s'
as $function$
declare
  v_profile public.attorney_profiles;
  v_outcome text;
  v_parameters jsonb;
  v_policy uuid;
  v_session uuid;
  v_session_expires timestamptz;
  v_intent public.instant_availability_intents;
  v_now timestamptz;
  v_lease timestamptz;
  v_id uuid;
  v_count integer;
begin
  if p_enabled is null then
    return 'invalid';
  end if;
  v_profile := public.lock_current_attorney_profile(true);
  if v_profile.id is null then
    return 'denied';
  end if;
  if not p_enabled then
    update public.instant_availability_intents as i
    set revoked_at = clock_timestamp()
    where i.attorney_id = v_profile.id
      and i.revoked_at is null;
    get diagnostics v_count = row_count;
    if v_count = 0 then
      return 'unchanged';
    end if;
    perform public.scheduling_audit(
      v_profile.user_id, 'attorney', 'instant_intent.disabled', 'attorney_profile', v_profile.id,
      null, jsonb_build_object('revoked_intents', v_count), null
    );
    return 'disabled';
  end if;
  if v_profile.profile_state is distinct from 'approved' then
    return 'denied';
  end if;
  -- DEV-001: an attorney who offers scheduled consultations only does not take Talk Now.
  if exists (
    select 1 from public.attorney_scheduling_settings as s
    where s.attorney_id = v_profile.id and s.offering_mode = 'scheduled'
  ) then
    return 'not_offered';
  end if;
  select p.outcome, p.parameters, p.policy_version_id
  into v_outcome, v_parameters, v_policy
  from public.scheduling_policy('bookability', null, clock_timestamp()) as p;
  if v_outcome is distinct from 'selected' then
    return 'unavailable';
  end if;
  select o.outcome, o.session_id, o.session_expires_at
  into v_outcome, v_session, v_session_expires
  from public.scheduling_observe_session(v_profile.user_id) as o;
  if v_outcome is distinct from 'observed' then
    return v_outcome;
  end if;
  select i.* into v_intent
  from public.instant_availability_intents as i
  where i.application_session_id = v_session
  for update;
  v_now := clock_timestamp();
  if v_intent.id is not null and v_intent.revoked_at is null and v_intent.expires_at > v_now then
    return 'unchanged';
  end if;
  v_lease := least(
    v_session_expires,
    v_now + make_interval(secs => (v_parameters ->> 'presence_window_seconds')::bigint)
  );
  if v_intent.id is null then
    insert into public.instant_availability_intents (
      attorney_id, application_session_id, enabled_at, expires_at
    ) values (v_profile.id, v_session, v_now, v_lease)
    returning id into v_id;
  else
    v_id := v_intent.id;
    v_lease := greatest(v_lease, v_intent.expires_at);
    update public.instant_availability_intents as i
    set enabled_at = v_now,
        revoked_at = null,
        expires_at = v_lease
    where i.id = v_id;
  end if;
  insert into public.audit_events (
    actor_user_id, actor_type, action_code, resource_type, resource_id,
    before_snapshot, after_snapshot, reason_code, policy_references,
    jurisdiction_id, occurred_at
  ) values (
    v_profile.user_id, 'attorney', 'instant_intent.enabled', 'instant_availability_intent', v_id,
    null, jsonb_build_object('expires_at', v_lease), null,
    jsonb_build_array(jsonb_build_object('policy_version_id', v_policy)), null, clock_timestamp()
  );
  return 'enabled';
end;
$function$;
