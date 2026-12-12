-- DEV-001 assignment 1 (performance): booking_slot_starts asked the response-hours model about every candidate
-- start (some thousand evaluations to answer "is there any start" for one length), and read the availability
-- windows for all of them; the model offers a start once enough working time lies before it, so the first offered
-- start is now found by halving, and the windows and the grid are decided only for the starts it offers. The rules,
-- the filters and the starts returned are unchanged; only the number of evaluations is.

create or replace function public.booking_slot_starts(
  p_attorney uuid,
  p_jurisdiction uuid,
  p_duration_minutes integer,
  p_from timestamptz,
  p_to timestamptz,
  p_limit integer,
  p_except_consultation uuid,
  p_time_change boolean
)
returns table (slot_start timestamptz, slot_end timestamptz)
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
set jit = off
as $function$
#variable_conflict use_column
declare
  v_length interval;
  v_now timestamptz;
  v_to timestamptz;
  v_parameters jsonb;
  v_pre_slot interval;
  v_minimum bigint;
  v_reservation bigint := 0;
  v_earliest timestamptz;
  -- DEV-001 release 6 staging fixes (P4): the effective buffers, grid, notice and zone.
  v_buffers record;
  v_prep interval;
  v_rec interval;
  v_zone text;
  -- DEV-001 release 6 staging fixes (P4, Model S): the attorney's policy, the listing reach and the working spans.
  v_model record;
  v_reach timestamptz;
  v_spans tstzmultirange;
  -- DEV-001 assignment 1: the candidate starts, and the first one the response-hours model offers.
  v_cands timestamptz[];
  v_thr timestamptz;
  v_lo integer;
  v_hi integer;
  v_mid integer;
begin
  if p_attorney is null
     or p_jurisdiction is null
     or p_duration_minutes is null
     or p_duration_minutes not between 1 and 1440
     or p_from is null
     or p_to is null
     or p_from >= p_to
     or p_limit is null
     or p_limit not between 1 and 1000 then
    return;
  end if;
  v_length := make_interval(mins => p_duration_minutes);
  v_now := clock_timestamp();
  -- PS-A7 (section 3.2): no new time is offered where the timing configuration is incomplete; a time change of an
  -- existing consultation is a commitment and is not affected (section 5).
  if not coalesce(p_time_change, false) and p_except_consultation is null
     and not public.consultation_timing_configured(p_jurisdiction, v_now) then
    return;
  end if;
  -- DEV-001 release 6 staging fixes (owner decision of 2026-12-07): the booking horizon (14 days when unset).
  v_to := public.scheduling_booking_horizon_end(p_attorney, p_jurisdiction, v_now);
  -- Request creation's refusals that do not depend on the client (request_create, scheduling_acquire_hold): the
  -- jurisdiction's scheduling policy, referral policy and scheduled response window selected now (else
  -- policy_unavailable), and the attorney's active Holds below the pending Hold cap (else cap_reached).
  select p.parameters into v_parameters
  from public.scheduling_policy('scheduling', p_jurisdiction, v_now) as p
  where p.outcome = 'selected';
  if v_parameters is null
     or (
       select s.outcome
       from public.policy_select_version('referral', p_jurisdiction, null, v_now) as s
       where s.policy_version_id is not null
     ) is distinct from 'selected'
     or (
       select w.outcome
       from public.request_response_window(p_jurisdiction, 'scheduled', v_now) as w
     ) is distinct from 'selected'
     or (
       select count(*)
       from public.slot_holds as h
       where h.attorney_id = p_attorney
         and h.released_at is null
         and h.expires_at > v_now
     )
     -- DEV-001 release 6 staging fixes (P3): the cap counts active time changes too.
     + (
       select count(*)
       from public.consultation_time_changes as t
       where t.attorney_id = p_attorney
         and t.state = 'awaiting_attorney'
         and t.respond_by > v_now
     ) >= (v_parameters ->> 'pending_hold_cap')::bigint then
    return;
  end if;
  -- DEV-001 release 6 staging fixes (P4): a malformed P4 key offers nothing.
  select b.* into v_buffers from public.scheduling_attorney_buffers(p_attorney, p_jurisdiction, v_now) as b;
  if v_buffers.outcome is distinct from 'selected' then
    return;
  end if;
  -- The Hold request_create takes expires at the earliest of now plus the hold response window, the start minus the
  -- pre-slot interval and the response deadline (both of the others lie after now): a start whose pre-slot instant
  -- is not after now is refused too_late, so it is never offered.
  v_pre_slot := make_interval(secs => (v_parameters ->> 'hold_pre_slot_interval_seconds')::bigint);
  -- DEV-001 release 6 staging fixes (reconciliation A-A9): with a minimum response time configured, a start is kept
  -- only when its start less the pre-slot interval leaves the unpaid reservation plus that minimum after now.
  v_earliest := v_now;
  v_minimum := public.scheduling_optional_parameter(p_jurisdiction, 'scheduled_minimum_response_seconds', v_now);
  if v_minimum is not null then
    if (
      select f.authorization_timing
      from public.payment_flow_for_path(p_jurisdiction, 'scheduled', v_now) as f
      where f.outcome = 'selected'
    ) = 'before_attorney_decision' then
      v_reservation := coalesce(
        public.scheduling_optional_parameter(p_jurisdiction, 'scheduled_payment_reservation_seconds', v_now),
        (
          select w.window_seconds
          from public.request_response_window(p_jurisdiction, 'scheduled', v_now) as w
          where w.outcome = 'selected'
        ),
        0
      );
    end if;
    v_earliest := v_now + make_interval(secs => v_reservation + v_minimum);
  end if;
  -- DEV-001 release 6 staging fixes (P3): a time change has no payment step and its own minimum
  -- (reschedule_minimum_response_seconds, applied by its command and read).
  if coalesce(p_time_change, false) then
    v_earliest := v_now;
  end if;
  -- DEV-001 release 6 staging fixes (P4, Model S): with the response-hours model on, an attorney not receiving
  -- scheduled requests offers no start, and a start is kept only when the model offers it at the listing reach (the
  -- working spans read once, to the horizon).
  select a.* into v_model from public.scheduling_attorney_policy(p_attorney, p_jurisdiction, v_now) as a;
  if coalesce(v_model.model_s_enabled, false) then
    if not coalesce(v_model.receiving, false)
       or public.attorney_effective_zone(p_attorney) is null
       or v_model.scheduled_ceiling_s is null then
      return;
    end if;
    -- DEV-001 release 6 staging fixes (P3): a time change reaches the attorney now.
    v_reach := to_timestamp(floor(extract(epoch from
      case when coalesce(p_time_change, false) then v_now else public.scheduling_model_s_reach(p_jurisdiction, v_now) end
    )));
    v_spans := public.scheduling_working_spans(p_attorney, p_jurisdiction, v_reach, greatest(v_to, v_reach), null);
  end if;
  -- DEV-001 release 6 staging fixes (P4): with a buffer or the grid configured, the candidates come from the open parts
  -- (not truncated at the notice), the buffered slot inside one open part and one availability window.
  if v_buffers.buffered or v_buffers.grid_min is not null then
    v_prep := make_interval(secs => v_buffers.prep_s);
    v_rec := make_interval(secs => v_buffers.rec_s);
    v_zone := public.attorney_effective_zone(p_attorney);
    if v_buffers.grid_min is not null and v_zone is null then
      return;
    end if;
    with parts as materialized (
      select o.part_start, o.part_end
      -- DEV-001 release 6 staging fixes (P3): one Consultation excepted.
      from public.scheduling_open_parts(p_attorney, p_jurisdiction, v_now, v_to, p_except_consultation) as o
    )
    select array_agg(s.start_at order by s.start_at) into v_cands
    from (
      select g as start_at
      from parts as o
      cross join lateral generate_series(
        to_timestamp(
          (
            ceil(extract(epoch from o.part_start + v_prep) / (case when v_buffers.grid_min is null then 1800 else 900 end))
            * (case when v_buffers.grid_min is null then 1800 else 900 end)
          )::double precision
        ),
        o.part_end - v_length - v_rec,
        case when v_buffers.grid_min is null then interval '30 minutes' else interval '15 minutes' end
      ) as g
    ) as s
    where s.start_at >= p_from
      and s.start_at < p_to
      and s.start_at >= v_now + make_interval(secs => v_buffers.notice_s)
      and s.start_at - v_pre_slot > v_now
      and s.start_at - v_pre_slot >= v_earliest;
  else
    select array_agg(s.start_at order by s.start_at) into v_cands
    from (
      select g as start_at
      -- DEV-001 release 6 staging fixes (P3): one Consultation excepted.
      from public.scheduling_offered_windows(p_attorney, p_jurisdiction, 1000, p_except_consultation) as w
      cross join lateral generate_series(
        to_timestamp((ceil(extract(epoch from w.window_start) / 1800) * 1800)::double precision),
        w.window_end - v_length,
        interval '30 minutes'
      ) as g
    ) as s
    where s.start_at >= p_from
      and s.start_at < p_to
      and s.start_at - v_pre_slot > v_now
      and s.start_at - v_pre_slot >= v_earliest;
  end if;
  if v_cands is null or cardinality(v_cands) = 0 then
    return;
  end if;
  -- DEV-001 assignment 1 (performance): the response-hours model offers a start exactly when enough working time
  -- lies before it (the working time counted up to the start less its preparation and pre-slot, and to the model's
  -- ceiling, grows with the start and never shrinks), so among the ordered candidates it offers none up to a point
  -- and every one from there on. The first offered start is found by halving, in log(n) evaluations of the same
  -- model, instead of one evaluation of every candidate; the starts returned are the same.
  if v_spans is not null then
    v_lo := 1;
    v_hi := cardinality(v_cands) + 1;
    while v_lo < v_hi loop
      v_mid := (v_lo + v_hi) / 2;
      if (
        select c.outcome
        from public.scheduling_model_s_compute(
          v_spans, v_reach, v_cands[v_mid], v_buffers.prep_s, v_model.pre_slot_s, v_model.scheduled_ceiling_s,
          v_model.minimum_response_s, v_model.share_pct, v_model.overnight_floor_s, v_model.overnight_cap_s
        ) as c
      ) = 'offered' then
        v_hi := v_mid;
      else
        v_lo := v_mid + 1;
      end if;
    end loop;
    if v_lo > cardinality(v_cands) then
      return;
    end if;
    v_thr := v_cands[v_lo];
  end if;
  -- The availability windows and the grid are decided only for the candidates the model offers (none, when it
  -- offers none), and the windows are read only then.
  return query
  with rule_windows as materialized (
    select w.window_start, w.window_end
    from public.scheduling_expand_availability(
      p_attorney,
      (v_now at time zone 'UTC')::date - 1,
      (v_to at time zone 'UTC')::date + 1
    ) as w
  )
  select u.start_at, u.start_at + v_length
  from unnest(v_cands) as u(start_at)
  where (v_thr is null or u.start_at >= v_thr)
    -- DEV-001 release 6 staging fixes (P4): the grid (no grid configured offers every candidate).
    and public.scheduling_start_on_grid(u.start_at, v_buffers.grid_min, v_zone)
    and exists (
      select 1
      from rule_windows as r
      where r.window_start <= u.start_at - coalesce(v_prep, interval '0')
        and r.window_end >= u.start_at + v_length + coalesce(v_rec, interval '0')
    )
  order by u.start_at
  limit p_limit;
end;
$function$;
