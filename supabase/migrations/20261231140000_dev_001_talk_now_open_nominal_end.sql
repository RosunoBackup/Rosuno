-- DEV-001 (booking correction, owner-reported): a Talk Now consultation that was started and never ended (for example
-- one abandoned in its room) kept counting as the client's open Talk Now forever, so every later Talk Now request was
-- refused with "you already have a Talk Now request open". A started consultation now stops counting once its nominal
-- end (its booked length from the start, the same rule the busy-attorney check uses) has passed; a consultation still
-- inside its time, and a request still waiting for the attorney, count exactly as before. Nothing else changes: the
-- same function with one condition added. No record is edited, deleted or given an outcome. Forward-only.

CREATE OR REPLACE FUNCTION public.request_create(p_referral_id uuid, p_path text, p_modality text, p_duration_minutes integer, p_slot_start timestamp with time zone, p_client_message text)
 RETURNS TABLE(outcome text, request_id uuid, problem text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
#variable_conflict use_column
declare
  v_user uuid;
  v_client uuid;
  v_intake uuid;
  v_state text;
  v_referral public.referrals;
  v_path text;
  v_area uuid;
  v_now timestamptz;
  v_refusal text;
  v_problem text;
  v_selection text;
  v_referral_policy uuid;
  v_limit record;
  v_window record;
  v_request uuid;
  v_evaluation uuid;
  v_area_evaluation uuid;
  v_result text;
  v_bookability uuid;
  v_bookability_result text;
  v_slot_end timestamptz;
  v_quote record;
  v_calculated timestamptz;
  v_fee uuid;
  v_hold_outcome text;
  v_hold uuid;
  v_hold_problem text;
  v_final_state text := 'created';
  v_policy_references jsonb;
  v_flow record;
  v_open uuid;
  v_reservation bigint;
  -- DEV-001 release 6 staging fixes (P4, Model S): the deadline at the creation under the at-acceptance flow.
  v_model_s_outcome text;
  v_model_s_deadline timestamptz;
begin
  if p_referral_id is null
     or p_path is null
     or p_path not in ('instant', 'scheduled')
     or p_modality is null
     or p_modality !~ '^[a-z][a-z0-9_]{1,31}$'
     or p_duration_minutes is null
     or p_duration_minutes not between 1 and 1440
     or (p_path = 'scheduled' and p_slot_start is null)
     or (p_path = 'instant' and p_slot_start is not null)
     or (p_client_message is not null and btrim(p_client_message) = '') then
    return query select 'invalid'::text, null::uuid, null::text;
    return;
  end if;
  -- Beyond the technical ceiling (PS-A1), longer than any configurable maximum.
  if p_client_message is not null and char_length(p_client_message) > 20000 then
    return query select 'message_too_long'::text, null::uuid, null::text;
    return;
  end if;
  select l.user_id, l.client_id into v_user, v_client from public.lock_current_client() as l;
  if v_client is null then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;
  select r.intake_id into v_intake
  from public.referrals as r
  join public.intakes as i on i.id = r.intake_id
  where r.id = p_referral_id
    and i.client_id = v_client;
  if not found then
    return query select 'not_found'::text, null::uuid, null::text;
    return;
  end if;
  perform 1
  from public.intakes as i
  where i.id = v_intake
    and i.client_id = v_client
  for update;
  v_state := public.intake_expire_if_due(v_intake);
  if v_state is null or v_state not in ('submitted', 'active') then
    return query select 'intake_not_ready'::text, null::uuid, null::text;
    return;
  end if;
  select r.* into v_referral
  from public.referrals as r
  where r.id = p_referral_id
  for update;
  if exists (select 1 from public.consultation_requests as q where q.referral_id = p_referral_id) then
    return query select 'already_requested'::text, null::uuid, null::text;
    return;
  end if;
  if v_referral.outcome_code is not null or v_referral.attorney_id is null then
    return query select 'not_available'::text, null::uuid, 'referral_ended'::text;
    return;
  end if;
  -- DEV-001 release 5: no Request (scheduled or Talk Now) in a jurisdiction on the waitlist, restricted or suspended,
  -- read under a share lock on the jurisdiction so that a concurrent lifecycle change either waits for this Request or
  -- is seen here.
  perform 1
  from public.jurisdictions as j
  where j.id = v_referral.jurisdiction_id
  for share;
  if public.jurisdiction_marketplace_closed(v_referral.jurisdiction_id) then
    return query select 'not_available'::text, null::uuid, 'jurisdiction_closed'::text;
    return;
  end if;
  -- DEV-001 release 6 (DEC-20261201-MFA-ACTIVATION): no Request (scheduled or Talk Now) for an attorney whose
  -- account has not recorded a verified second factor: the directory never lists one, and the marker is never
  -- cleared, so this refuses only a Referral made otherwise.
  if not exists (
    select 1
    from public.attorney_profiles as p
    join public.users as u on u.id = p.user_id
    where p.id = v_referral.attorney_id
      and u.mfa_enrolled_at is not null
      -- DEV-001 release 6 (pass 18a, owner decision register row 38): nor for one who has not gone live or has paused their listing.
      and public.attorney_marketplace_live(p.id)
  ) then
    return query select 'not_available'::text, null::uuid, 'not_listed'::text;
    return;
  end if;
  v_path := public.request_referral_path(p_referral_id);
  if v_path is distinct from p_path then
    return query select 'invalid'::text, null::uuid, null::text;
    return;
  end if;
  -- DEV-001 release 6 staging fixes (D-B): no Request (scheduled or Talk Now) unless the practice area of the latest
  -- saved version of the Referral's legal matter is one the attorney is approved for in the Referral's jurisdiction
  -- now (booking_matter_matches).
  if not public.booking_matter_matches(v_intake, v_referral.attorney_id, v_referral.jurisdiction_id, clock_timestamp()) then
    return query select 'not_available'::text, null::uuid, 'practice_area_mismatch'::text;
    return;
  end if;
  -- DEV-001 release 6 staging fixes (reconciliation A-A5): one unpaid reservation per client. Another Request of the
  -- client still in the payment step (created, payment_authorized or slot_held, not past its deadline, quote or Hold)
  -- is answered with its id, so the client can continue or withdraw it. The client is locked (lock_current_client).
  select q.id into v_open
  from public.consultation_requests as q
  where q.client_id = v_client
    and q.state in ('created', 'payment_authorized', 'slot_held')
    and not coalesce(public.request_expired_due(q.id), false)
  order by q.created_at desc, q.id desc
  limit 1;
  if v_open is not null then
    return query select 'payment_pending'::text, v_open, null::text;
    return;
  end if;
  -- DEV-001 release 6 staging fixes (reconciliation A-A6, TN-T02): one open Talk Now per client, until its
  -- Consultation is over.
  if p_path = 'instant' then
    select q.id into v_open
    from public.consultation_requests as q
    where q.client_id = v_client
      and q.request_path = 'instant'
      and (
        (q.state in ('created', 'payment_authorized', 'awaiting_attorney')
         and not coalesce(public.request_expired_due(q.id), false))
        or exists (
          select 1
          from public.consultations as c
          where c.consultation_request_id = q.id
            and c.state in ('created', 'ready', 'live')
            and c.ended_at is null
            and (
              -- DEV-001 release 6 staging fixes (P2): a live reference Talk Now still counts until its session is
              -- over (one that could not go ahead stops counting when its window closes).
              (c.started_at is not null
               and coalesce(public.consultation_nominal_end(c.id), 'infinity'::timestamptz) > clock_timestamp()
               and not exists (
                 select 1 from public.consultation_timings as x
                 where x.consultation_id = c.id and x.session_ended_at is not null
               ))
              or exists (
                select 1
                from public.consultation_timing(c.id, clock_timestamp()) as t
                where t.outcome = 'selected'
                  and t.closes_at > clock_timestamp()
              )
            )
        )
      )
    order by q.created_at desc, q.id desc
    limit 1;
    if v_open is not null then
      return query select 'talk_now_open'::text, v_open, null::text;
      return;
    end if;
  end if;
  -- DEV-001 release 6 staging fixes (reconciliation B-A2, S1b): no scheduled slot overlapping a confirmed Booking of
  -- the client or an active Hold of one of the client's undecided Requests (touching is allowed).
  -- DEV-001 release 6 staging fixes (P3): the one client-overlap predicate, which also counts the
  -- client's active time changes.
  if p_path = 'scheduled' and public.scheduling_client_overlap(
    v_client, p_slot_start, p_slot_start + make_interval(mins => p_duration_minutes), null
  ) then
    return query select 'not_available'::text, null::uuid, 'client_overlap'::text;
    return;
  end if;
  select case
    when p.client_filter_context ->> 'practice_area_id'
         ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (p.client_filter_context ->> 'practice_area_id')::uuid
  end
  into v_area
  from public.referral_presentations as p
  where p.referral_id = p_referral_id
    and p.attorney_id = v_referral.attorney_id
  limit 1;
  -- The attorney's scheduling lock before any Request or Hold row (S4 lock order).
  perform public.scheduling_lock_attorney(v_referral.attorney_id);
  begin
    v_now := clock_timestamp();

    -- 1. The referral policy of the Referral's jurisdiction.
    select s.outcome, s.policy_version_id
    into v_selection, v_referral_policy
    from public.policy_select_version('referral', v_referral.jurisdiction_id, null, v_now) as s;
    if v_selection is distinct from 'selected' or v_referral_policy is null then
      v_refusal := 'policy_unavailable';
      raise exception 'request refused' using errcode = 'RS601';
    end if;

    -- 1a. The message limit of that referral policy (PS-A3 section 3.3), only when a message is given.
    if p_client_message is not null then
      select l.outcome, l.maximum_characters
      into v_limit
      from public.request_message_limit(v_referral_policy) as l;
      if v_limit.outcome = 'absent' then
        v_refusal := 'message_not_permitted';
        raise exception 'request refused' using errcode = 'RS601';
      end if;
      if v_limit.outcome is distinct from 'set' then
        v_refusal := 'policy_unavailable';
        raise exception 'request refused' using errcode = 'RS601';
      end if;
      if char_length(p_client_message) > v_limit.maximum_characters then
        v_refusal := 'message_too_long';
        raise exception 'request refused' using errcode = 'RS601';
      end if;
    end if;

    -- 2. The response window for the path.
    select w.outcome, w.policy_version_id, w.window_seconds
    into v_window
    from public.request_response_window(v_referral.jurisdiction_id, p_path, v_now) as w;
    if v_window.outcome is distinct from 'selected' then
      v_refusal := 'policy_unavailable';
      raise exception 'request refused' using errcode = 'RS601';
    end if;

    -- 2a. DEV-001 release 6 staging fixes (reconciliation A-A1, A-A2): the payment flow, read once; when it
    -- authorizes before the attorney decision and the path's reservation key is set, the unpaid Request (and so its
    -- Hold) is kept for the reservation, not the response window, which starts when the payment is confirmed.
    select f.* into v_flow
    from public.payment_flow_for_path(v_referral.jurisdiction_id, p_path, v_now) as f;
    if v_flow.outcome = 'selected' and v_flow.authorization_timing = 'before_attorney_decision' then
      v_reservation := public.scheduling_optional_parameter(
        v_referral.jurisdiction_id, p_path || '_payment_reservation_seconds', v_now
      );
    end if;

    -- 2b. DEV-001 release 6 staging fixes (P4, Model S): a scheduled Request authorized at the attorney's acceptance
    -- reaches the attorney now: with the response-hours model on and the start offered, its deadline is D now (never
    -- beyond the window), and the Hold's expiry follows it (scheduling_acquire_hold's earliest-of). A start not offered
    -- is refused at step 5 (scheduling_slot_problem).
    if p_path = 'scheduled'
       and v_flow.outcome = 'selected'
       and v_flow.authorization_timing = 'at_attorney_acceptance' then
      select m.outcome, m.deadline into v_model_s_outcome, v_model_s_deadline
      from public.scheduling_model_s(v_referral.attorney_id, v_referral.jurisdiction_id, v_now, p_slot_start, null) as m;
    end if;

    -- 3. The Request, with its duration and the client's message as given.
    insert into public.consultation_requests (
      intake_id, client_id, selected_attorney_id, referral_id, request_path,
      referral_policy_version_id, requested_modality, requested_duration_minutes, client_message,
      state, response_deadline_at
    ) values (
      v_intake, v_client, v_referral.attorney_id, p_referral_id, p_path,
      v_referral_policy, p_modality, p_duration_minutes, p_client_message,
      'created',
      -- DEV-001 release 6 staging fixes (P4, Model S): D when offered (2b).
      case
        when v_model_s_outcome = 'offered' then least(
          clock_timestamp() + make_interval(secs => coalesce(v_reservation, v_window.window_seconds)),
          v_model_s_deadline
        )
        else clock_timestamp() + make_interval(secs => coalesce(v_reservation, v_window.window_seconds))
      end
    )
    returning id into v_request;

    -- 4. Fresh eligibility (jurisdiction context, and the filtered practice-area context).
    select d.evaluation_id, d.result
    into v_evaluation, v_result
    from public.eligibility_record_decision_point(
      v_referral.attorney_id, v_referral.jurisdiction_id, null, v_now
    ) as d;
    if v_result is distinct from 'eligible' then
      v_refusal := 'not_available';
      v_problem := 'not_eligible';
      raise exception 'request refused' using errcode = 'RS601';
    end if;
    if v_area is not null then
      select d.evaluation_id, d.result
      into v_area_evaluation, v_result
      from public.eligibility_record_decision_point(
        v_referral.attorney_id, v_referral.jurisdiction_id, v_area, v_now
      ) as d;
      if v_result is distinct from 'eligible' then
        v_refusal := 'not_available';
        v_problem := 'not_eligible';
        raise exception 'request refused' using errcode = 'RS601';
      end if;
      v_evaluation := v_area_evaluation;
    end if;

    -- 5. Fresh Bookability for the Request.
    if p_path = 'scheduled' then
      v_slot_end := p_slot_start + make_interval(mins => p_duration_minutes);
    end if;
    select b.result, b.evaluation_id
    into v_bookability_result, v_bookability
    from public.scheduling_evaluate_bookability(
      v_referral.attorney_id, v_evaluation, 'consultation_request', v_request,
      p_modality, p_slot_start, v_slot_end
    ) as b;
    if v_bookability_result is distinct from 'bookable' then
      v_refusal := 'not_available';
      select f ->> 'reason' into v_problem
      from public.bookability_evaluations as e
      cross join lateral jsonb_array_elements(e.constraint_results) with ordinality as x(f, n)
      where e.id = v_bookability
        and (f ->> 'passed') is distinct from 'true'
      order by x.n
      limit 1;
      v_problem := coalesce(v_problem, 'not_bookable');
      raise exception 'request refused' using errcode = 'RS601';
    end if;

    -- 6. The quote from the attorney's current offer and the Fee Calculation.
    select q.* into v_quote
    from public.pricing_quote(
      v_referral.attorney_id, v_referral.jurisdiction_id, p_modality, p_duration_minutes, v_now
    ) as q;
    if v_quote.outcome is distinct from 'priced' then
      v_refusal := coalesce(v_quote.outcome, 'policy_unavailable');
      raise exception 'request refused' using errcode = 'RS601';
    end if;
    v_calculated := clock_timestamp();
    insert into public.fee_calculations (
      consultation_request_id, fee_policy_version_id, attorney_listed_price_minor,
      platform_fee_minor, client_fee_minor, tax_or_other_required_fee_minor,
      total_client_amount_minor, currency_code, quote_valid_until, calculated_at,
      supersedes_fee_calculation_id, calculation_snapshot
    ) values (
      v_request, v_quote.fee_policy_version_id, v_quote.attorney_listed_price_minor,
      v_quote.platform_fee_minor, v_quote.client_fee_minor, v_quote.tax_or_other_required_fee_minor,
      v_quote.total_client_amount_minor, v_quote.currency_code,
      v_calculated + make_interval(secs => v_quote.quote_validity_seconds), v_calculated,
      null, v_quote.calculation_snapshot
    )
    returning id into v_fee;

    -- 7. Scheduled: the Hold (exactly the offer's duration), then slot_held.
    if p_path = 'scheduled' then
      select a.outcome, a.hold_id, a.problem
      into v_hold_outcome, v_hold, v_hold_problem
      from public.scheduling_acquire_hold(v_request, p_slot_start, v_slot_end) as a;
      if v_hold_outcome is distinct from 'held' then
        v_refusal := case
          when v_hold_outcome in ('not_available', 'cap_reached', 'too_late', 'policy_unavailable')
            then v_hold_outcome
          else 'not_available'
        end;
        v_problem := v_hold_problem;
        raise exception 'request refused' using errcode = 'RS601';
      end if;
      -- DEV-001 release 6 staging fixes (M1): the response deadline becomes the Hold's expiry, which ends the
      -- scheduled Request when it passes (never later than the stored deadline: the Hold never outlives it).
      update public.consultation_requests as r
      set state = 'slot_held',
          response_deadline_at = least(
            r.response_deadline_at,
            (select h.expires_at from public.slot_holds as h where h.id = v_hold)
          )
      where r.id = v_request;
      v_final_state := 'slot_held';
    end if;

    -- 7a. MVP-001 S7 (G-3 seam): when the payment_flow policy selected for the Referral's jurisdiction and its
    -- single active Regulatory Mode authorizes the scheduled path at the attorney's acceptance (no authorization
    -- before the decision), the scheduled Request moves slot_held -> awaiting_attorney now (DM section 9). Anything
    -- else (no selectable flow, authorization before the decision, the instant path) leaves the state as it is.
    if p_path = 'scheduled' then
      -- (The flow was read at step 2a, for this path and instant.)
      if v_flow.outcome = 'selected' and v_flow.authorization_timing = 'at_attorney_acceptance' then
        update public.consultation_requests as r
        set state = 'awaiting_attorney'
        where r.id = v_request;
        v_final_state := 'awaiting_attorney';
      end if;
    end if;

    -- 8. One audit event.
    select case when jsonb_typeof(e.policy_references) = 'array' then e.policy_references else '[]'::jsonb end
    into v_policy_references
    from public.eligibility_evaluations as e
    where e.id = v_evaluation;
    v_policy_references := coalesce(v_policy_references, '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object('policy_type_code', 'referral', 'policy_version_id', v_referral_policy),
      jsonb_build_object('policy_type_code', 'fee', 'policy_version_id', v_quote.fee_policy_version_id),
      jsonb_build_object(
        'policy_type_code', 'fee',
        'policy_version_id', v_quote.calculation_snapshot -> 'inputs' -> 'platform_fee_policy_version_id'
      ),
      jsonb_build_object('policy_type_code', 'scheduling', 'policy_version_id', v_window.policy_version_id)
    );
    if v_final_state = 'awaiting_attorney' then
      v_policy_references := v_policy_references || jsonb_build_array(
        jsonb_build_object('policy_type_code', 'payment_flow', 'policy_version_id', v_flow.policy_version_id)
      );
    end if;
    insert into public.audit_events (
      actor_user_id, actor_type, action_code, resource_type, resource_id,
      before_snapshot, after_snapshot, reason_code, policy_references,
      jurisdiction_id, occurred_at
    ) values (
      v_user, 'client', 'consultation_request.created', 'consultation_request', v_request,
      null,
      jsonb_build_object(
        'referral_id', p_referral_id,
        'intake_id', v_intake,
        'attorney_id', v_referral.attorney_id,
        'request_path', p_path,
        'requested_modality', p_modality,
        'duration_minutes', p_duration_minutes,
        'state', v_final_state,
        'eligibility_evaluation_id', v_evaluation,
        'bookability_evaluation_id', v_bookability,
        'fee_calculation_id', v_fee,
        'offer_id', v_quote.calculation_snapshot -> 'inputs' -> 'offer' -> 'id',
        'hold_id', v_hold,
        'attorney_listed_price_minor', v_quote.attorney_listed_price_minor,
        'platform_fee_minor', v_quote.platform_fee_minor,
        'client_fee_minor', v_quote.client_fee_minor,
        'tax_or_other_required_fee_minor', v_quote.tax_or_other_required_fee_minor,
        'total_client_amount_minor', v_quote.total_client_amount_minor,
        'currency_code', v_quote.currency_code,
        'quote_valid_until', v_calculated + make_interval(secs => v_quote.quote_validity_seconds),
        'payment_reservation_seconds', v_reservation
      ),
      null, v_policy_references, v_referral.jurisdiction_id, clock_timestamp()
    );
  exception
    when sqlstate 'RS601' then
      return query select v_refusal, null::uuid, v_problem;
      return;
    when unique_violation then
      return query select 'already_requested'::text, null::uuid, null::text;
      return;
    when foreign_key_violation then
      return query select 'not_available'::text, null::uuid, null::text;
      return;
  end;
  return query select 'created'::text, v_request, null::text;
end;
$function$;
