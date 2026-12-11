-- DEV-001 presence reconnect grace (the owner's decision of 2026-12-11: Talk Now tolerates a brief connection
-- interruption and recovers by itself, without advertising an unreachable attorney as available for long).
--
-- scheduling_renew_instant_lease renewed only a lease that had not yet lapsed, so one late heartbeat (a throttled
-- background tab, a dropped connection) switched Talk Now off until the attorney turned it on again. The attorney's
-- unrevoked intent is now also renewed when it lapsed no longer ago than the optional bookability parameter
-- presence_reconnect_grace_seconds (0 to 3600; absent means no grace, exactly as before) and the attorney's own
-- verified session is observed again. Nothing else changes: the lease itself stays short and is the only thing the
-- directory and the booking read, so an unreachable attorney stops being offered at the lease's own deadline; a
-- revoked intent (the attorney turned Talk Now off, signed out or changed what they offer) and an ended, revoked or
-- expired session are never renewed; after the grace the intent stays lapsed until the attorney turns it on again.
-- No relation, column, constraint, index, trigger, policy, type, capability code, seed, default or grant is added.
--
-- Rollback is forward-only: a separately authorized corrective migration may restore the 20261220050000 body.

create or replace function public.scheduling_renew_instant_lease(p_session_id uuid, p_session_expires_at timestamptz)
returns void
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_outcome text;
  v_parameters jsonb;
  v_policy uuid;
  v_grace_text text;
  v_now timestamptz := clock_timestamp();
  v_window interval;
  v_grace interval;
  v_attorney uuid;
begin
  select p.outcome, p.parameters, p.policy_version_id
  into v_outcome, v_parameters, v_policy
  from public.scheduling_policy('bookability', null, v_now) as p;
  if v_outcome is distinct from 'selected' then
    return;
  end if;
  v_window := make_interval(secs => (v_parameters ->> 'presence_window_seconds')::bigint);
  -- scheduling_policy answers only the keys it checks; the optional grace is read from the selected version itself.
  select v.parameters ->> 'presence_reconnect_grace_seconds' into v_grace_text
  from public.policy_versions as v where v.id = v_policy;
  v_grace := make_interval(secs => coalesce(
    case
      when v_grace_text ~ '^[0-9]{1,4}$' then least(v_grace_text::bigint, 3600)
    end, 0));
  select a.id into v_attorney
  from public.application_sessions as s
  join public.attorney_profiles as a on a.user_id = s.user_id
  where s.id = p_session_id
    and s.ended_at is null
    and s.revoked_at is null
    and s.expires_at > v_now;
  if v_attorney is null then
    return;
  end if;
  update public.instant_availability_intents as i
  set expires_at = least(s.expires_at, v_now + v_window)
  from public.application_sessions as s
  where s.id = i.application_session_id
    and i.attorney_id = v_attorney
    and i.revoked_at is null
    and i.expires_at > v_now - v_grace
    and s.ended_at is null
    and s.revoked_at is null
    and s.expires_at > v_now
    and i.expires_at < least(s.expires_at, v_now + v_window);
end;
$function$;

comment on function public.scheduling_renew_instant_lease(uuid, timestamptz) is
  'DEV-001 presence reconnect grace: renews the attorney''s unrevoked Instant lease while it is live or lapsed no longer ago than the optional bookability presence_reconnect_grace_seconds (absent: none), only for a live application session. Internal; no API role executes it.';
