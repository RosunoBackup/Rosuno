-- DEV-001 hosted defects (owner report 2026-12-10): the attorney's Talk Now state is one value chosen by a fixed
-- precedence, so one condition (for example "timing is not configured") hid the others (for example a Consultation that
-- keeps the attorney busy). This adds one read-only function that lists every blocker that applies to the signed-in
-- attorney at this moment, each evaluated on its own. It decides nothing, changes no state, stores nothing and adds no
-- policy value: it repeats the existing predicates the Talk Now state and the discovery read already use.
--
-- Codes: timing_not_configured (no licensed jurisdiction has complete consultation timing), signed_out (no live
-- application session), away (live session, presence not observed), busy_consultation (an open Consultation, with its
-- end where known), busy_request (engaged in a Talk Now request), recovery (inside a recovery interval, with its end),
-- not_listed (listed in no licensed jurisdiction), intent_off (no live Talk Now intent). aal2 and the attorney's own
-- active account only; any other caller gets no row.

create function public.attorney_talk_now_blockers()
returns table (blocker_code text, until_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_attorney uuid;
  v_user uuid;
  v_now timestamptz := clock_timestamp();
  v_live boolean := false;
  v_observed boolean;
  v_until timestamptz;
begin
  if public.current_session_aal2() is not true then
    return;
  end if;
  select p.id, u.id into v_attorney, v_user
  from public.attorney_profiles as p
  join public.users as u on u.id = p.user_id
  where u.auth_user_id = auth.uid()
    and u.account_state = 'active';
  if v_attorney is null then
    return;
  end if;
  if exists (select 1 from public.licenses as l where l.attorney_id = v_attorney)
     and not exists (
       select 1 from public.licenses as l
       where l.attorney_id = v_attorney
         and public.consultation_timing_configured(l.jurisdiction_id, v_now)
     ) then
    return query select 'timing_not_configured'::text, null::timestamptz;
  end if;
  select exists (
    select 1 from public.application_sessions as s
    where s.user_id = v_user and s.ended_at is null and s.revoked_at is null and s.expires_at > v_now
  ) into v_live;
  if not v_live then
    return query select 'signed_out'::text, null::timestamptz;
  else
    select pr.observed into v_observed from public.scheduling_presence(v_attorney) as pr;
    if not coalesce(v_observed, false) then
      return query select 'away'::text, null::timestamptz;
    end if;
  end if;
  if public.consultation_attorney_busy(v_attorney, null, v_now) then
    return query select 'busy_consultation'::text, public.consultation_attorney_busy_until(v_attorney, null, v_now);
  end if;
  if public.attorney_talk_now_engaged(v_attorney, null) then
    select min(r.response_deadline_at) into v_until
    from public.consultation_requests as r
    where r.selected_attorney_id = v_attorney
      and r.request_path = 'instant'
      and r.state in ('created', 'payment_authorized', 'awaiting_attorney')
      and not coalesce(public.request_expired_due(r.id), false);
    return query select 'busy_request'::text, v_until;
  end if;
  select min(i.protected_to) into v_until
  from public.scheduling_protected_intervals(v_attorney, v_now, null, null) as i
  where i.kind = 'recovery' and i.protected_from <= v_now and i.protected_to > v_now;
  if v_until is not null then
    return query select 'recovery'::text, v_until;
  end if;
  if exists (select 1 from public.licenses as l where l.attorney_id = v_attorney)
     and not exists (
       select 1 from public.licenses as l
       where l.attorney_id = v_attorney and public.discovery_attorney_listed(v_attorney, l.jurisdiction_id)
     ) then
    return query select 'not_listed'::text, null::timestamptz;
  end if;
  if not exists (
    select 1
    from public.instant_availability_intents as i
    join public.application_sessions as s on s.id = i.application_session_id
    where i.attorney_id = v_attorney
      and i.revoked_at is null
      and i.enabled_at <= v_now
      and i.expires_at > v_now
      and s.ended_at is null
      and s.revoked_at is null
      and s.expires_at > v_now
  ) then
    return query select 'intent_off'::text, null::timestamptz;
  end if;
end;
$function$;

revoke all on function public.attorney_talk_now_blockers() from public, anon, authenticated, service_role;
grant execute on function public.attorney_talk_now_blockers() to authenticated;

comment on function public.attorney_talk_now_blockers() is
  'DEV-001 hosted defects: every condition that currently keeps the signed-in attorney (aal2, active account) from Talk Now, each evaluated on its own (timing_not_configured, signed_out, away, busy_consultation, busy_request, recovery, not_listed, intent_off) with its end where known. Read-only; decides nothing; other callers get no row.';
