-- DEV-001 hosted defects (owner report 2026-12-10): a person who registers with an address that already has an account
-- sees the same neutral screen as everyone (account-enumeration protection stays) and, until now, got nothing. This
-- tells the owner of that address, by the existing notification system (in-app and email), that someone used their
-- address to register and where to sign in or reset the password. It carries no link that signs anyone in.
--
-- Added: the notification type registration_existing_account (source: its audit event registration.existing_account_attempt,
-- resource the account's user), the next notifications type check (v9: every v8 pair unchanged, one pair added), the four
-- vocabulary functions forward (bodies copied from 20261224030000 with only the marked additions), and
-- public.registration_existing_account_notice(p_email text): service_role only, answers nothing (void), reads no table for
-- its caller, resolves the address to an ACTIVE account, applies one notice per account per 24 hours (an engineering
-- abuse bound counted from the notifications themselves, so a form cannot be used to mail-bomb an address), writes one
-- audit event and emits through notification_emit. An unknown address, an unconfirmed or inactive account and a
-- limited one all end the same way, silently. Rollback is forward-only.

alter table public.notifications
  drop constraint notifications_type_v8_check,
  add constraint notifications_type_v9_check
    check (
      source_event_id is not null
      and (
        (notification_type = 'request_awaiting_decision' and source_event_type = 'consultation_request.awaiting_attorney')
        or (notification_type = 'request_accepted' and source_event_type = 'consultation_request.accepted')
        or (notification_type = 'request_declined' and source_event_type = 'consultation_request.declined')
        or (notification_type = 'request_expired' and source_event_type = 'consultation_request.expired')
        or (notification_type = 'consultation_ready' and source_event_type = 'consultation.ready')
        or (notification_type = 'message_received' and source_event_type = 'message.sent')
        or (notification_type = 'document_shared' and source_event_type = 'resource_sharing_grant.created')
        or (notification_type = 'consultation_cancelled' and source_event_type = 'consultation.cancelled')
        or (notification_type = 'consultation_outcome_recorded' and source_event_type = 'consultation.outcome_recorded')
        or (notification_type = 'review_available' and source_event_type = 'consultation.completed')
        or (notification_type = 'complaint_received' and source_event_type = 'complaint_case.opened')
        or (notification_type = 'request_withdrawn' and source_event_type = 'consultation_request.withdrawn')
        or (notification_type = 'application_submitted' and source_event_type = 'attorney_profile.application_submitted')
        or (notification_type = 'application_information_requested' and source_event_type = 'attorney_profile.information_requested')
        or (notification_type = 'application_status_changed' and source_event_type = 'attorney_profile.stage_changed')
        or (notification_type = 'practice_area_information_requested' and source_event_type = 'practice_area_request.information_requested')
        or (notification_type = 'practice_area_request_decided' and source_event_type = 'practice_area_request.decided')
        or (notification_type = 'practice_area_status_changed' and source_event_type = 'practice_area_authorisation.status_changed')
        or (notification_type = 'refund_confirmed' and source_event_type in ('payment_refund.full', 'payment_refund.partial'))
        -- DEV-001 release 6 staging fixes (P4): the two new pairs.
        or (notification_type = 'consultation_reminder' and source_event_type ~ '^booking\.reminder\.[0-9]{2,7}$')
        or (notification_type = 'payment_review_opened' and source_event_type = 'reconciliation_exception.opened')
        -- DEV-001 release 6 staging fixes (P2): the three consultation timing pairs.
        or (notification_type = 'consultation_joinable' and source_event_type = 'consultation.joinable')
        or (notification_type = 'consultation_flagged' and source_event_type = 'consultation.review_flagged')
        or (notification_type = 'consultation_started' and source_event_type = 'consultation.started')
        -- DEV-001 release 6 staging fixes (P3): the four time-change pairs (each source is the time change).
        or (notification_type = 'time_change_requested' and source_event_type = 'consultation_time_change.requested')
        or (notification_type = 'time_change_accepted' and source_event_type = 'consultation_time_change.accepted')
        or (notification_type = 'time_change_not_accepted'
            and source_event_type in ('consultation_time_change.declined', 'consultation_time_change.lapsed'))
        or (notification_type = 'time_change_withdrawn' and source_event_type = 'consultation_time_change.withdrawn')
        -- DEV-001 hosted defects: the existing-account notice (source is its audit event).
        or (notification_type = 'registration_existing_account' and source_event_type = 'registration.existing_account_attempt')
      )
    );

create or replace function public.notification_types()
returns text[]
language sql
immutable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
  select array[
    'request_awaiting_decision', 'request_accepted', 'request_declined', 'request_expired',
    'consultation_ready', 'message_received', 'document_shared',
    'consultation_cancelled', 'consultation_outcome_recorded', 'review_available', 'complaint_received',
    'request_withdrawn', 'application_submitted', 'application_information_requested', 'application_status_changed',
    'practice_area_information_requested', 'practice_area_request_decided', 'practice_area_status_changed',
    'refund_confirmed',
    -- DEV-001 release 6 staging fixes (P4): the reminder and the payment review notice.
    'consultation_reminder', 'payment_review_opened',
    -- DEV-001 release 6 staging fixes (P2): the consultation timing notices.
    'consultation_joinable', 'consultation_flagged', 'consultation_started',
    -- DEV-001 release 6 staging fixes (P3): the time-change notices.
    'time_change_requested', 'time_change_accepted', 'time_change_not_accepted', 'time_change_withdrawn',
    -- DEV-001 hosted defects: the existing-account notice.
    'registration_existing_account'
  ]::text[];
$function$;

create or replace function public.notification_recipient_role(p_notification public.notifications)
returns text
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_consultation uuid;
  v_client uuid;
  v_attorney uuid;
  v_role text;
begin
  if p_notification.notification_type = 'request_awaiting_decision' then
    return 'attorney';
  end if;
  if p_notification.notification_type in ('request_accepted', 'request_declined', 'request_expired') then
    return 'client';
  end if;
  if p_notification.notification_type in (
    'practice_area_information_requested', 'practice_area_request_decided', 'practice_area_status_changed'
  ) then
    -- DEV-001 pass 5: the attorney of the membership the event concerns; only that attorney receives it.
    select 'attorney' into v_role
    from public.practice_area_request_events as e
    join public.practice_area_authorisations as z on z.id = e.authorisation_id
    join public.attorney_profiles as ap on ap.id = z.attorney_id
    where e.id = p_notification.source_event_id
      and ap.user_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  if p_notification.notification_type = 'refund_confirmed' then
    -- DEV-001 release 6 staging fixes (F18): the client of the refunded payment's Request; only that client receives
    -- it (the source event is the staff refund request, an audit event on the payment).
    select 'client' into v_role
    from public.audit_events as a
    join public.payment_transactions as pt on pt.id = a.resource_id
    join public.consultation_requests as r on r.id = pt.consultation_request_id
    join public.client_profiles as cp on cp.id = r.client_id
    where a.id = p_notification.source_event_id
      and a.resource_type = 'payment_transaction'
      and a.action_code = 'payment.refund_requested'
      and cp.user_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  if p_notification.notification_type = 'payment_review_opened' then
    -- DEV-001 release 6 staging fixes (P4, H-6): the client of the reviewed payment's Request; only that client
    -- receives it.
    select 'client' into v_role
    from public.reconciliation_exceptions as e
    join public.payment_transactions as pt on pt.id = e.canonical_id
    join public.consultation_requests as r on r.id = pt.consultation_request_id
    join public.client_profiles as cp on cp.id = r.client_id
    where e.id = p_notification.source_event_id
      and e.canonical_type = 'payment_transaction'
      and cp.user_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  if p_notification.notification_type = 'request_withdrawn' then
    -- DEV-001 pass 7: the attorney the withdrawn Request had reached; only that attorney receives it.
    select 'attorney' into v_role
    from public.consultation_requests as r
    join public.attorney_profiles as ap on ap.id = r.selected_attorney_id
    where r.id = p_notification.source_event_id
      and ap.user_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  if p_notification.notification_type in (
    'application_submitted', 'application_information_requested', 'application_status_changed'
  ) then
    -- DEV-001 pass 7: the attorney whose own profile the audited stage event concerns; only that attorney receives it.
    select 'attorney' into v_role
    from public.audit_events as a
    join public.attorney_profiles as ap on ap.id = a.resource_id
    where a.id = p_notification.source_event_id
      and a.resource_type = 'attorney_profile'
      and ap.user_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  if p_notification.notification_type in (
    'time_change_requested', 'time_change_accepted', 'time_change_not_accepted', 'time_change_withdrawn'
  ) then
    -- DEV-001 release 6 staging fixes (P3): the attorney of the time change (requested, withdrawn) or its
    -- client (accepted, not accepted); only that participant receives it.
    select case
      when p_notification.notification_type in ('time_change_requested', 'time_change_withdrawn') then 'attorney'
      else 'client'
    end into v_role
    from public.consultation_time_changes as t
    join public.client_profiles as cp on cp.id = t.client_id
    join public.attorney_profiles as ap on ap.id = t.attorney_id
    where t.id = p_notification.source_event_id
      and p_notification.recipient_user_id = case
        when p_notification.notification_type in ('time_change_requested', 'time_change_withdrawn') then ap.user_id
        else cp.user_id
      end;
    return v_role;
  end if;
  if p_notification.notification_type = 'registration_existing_account' then
    -- DEV-001 hosted defects: the account the audited attempt concerned; only that account's owner receives it.
    select case
      when exists (select 1 from public.client_profiles as cp where cp.user_id = a.resource_id) then 'client'
      when exists (select 1 from public.attorney_profiles as ap where ap.user_id = a.resource_id) then 'attorney'
    end into v_role
    from public.audit_events as a
    where a.id = p_notification.source_event_id
      and a.action_code = 'registration.existing_account_attempt'
      and a.resource_type = 'user'
      and a.resource_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  if p_notification.notification_type = 'complaint_received' then
    -- The complainant's role in the case; only the complainant receives it.
    select public.complaint_complainant_role(k.complainant_user_id, k.consultation_id, k.referral_id) into v_role
    from public.complaint_cases as k
    where k.id = p_notification.source_event_id
      and k.complainant_user_id = p_notification.recipient_user_id;
    return v_role;
  end if;
  v_consultation := public.notification_consultation_of(p_notification);
  select cp.user_id, ap.user_id into v_client, v_attorney
  from public.consultations as c
  join public.client_profiles as cp on cp.id = c.client_id
  join public.attorney_profiles as ap on ap.id = c.attorney_id
  where c.id = v_consultation;
  if p_notification.recipient_user_id = v_client then
    return 'client';
  elsif p_notification.recipient_user_id = v_attorney then
    return 'attorney';
  end if;
  return null;
end;
$function$;

create or replace function public.notification_link_path(p_notification public.notifications)
returns text
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_role text;
  v_consultation uuid;
  v_request uuid;
  v_stage text;
begin
  v_role := public.notification_recipient_role(p_notification);
  if v_role is null then
    return null;
  end if;
  if p_notification.notification_type in (
    'request_awaiting_decision', 'request_accepted', 'request_declined', 'request_expired'
  ) then
    return '/' || v_role || '/requests/' || p_notification.source_event_id::text;
  end if;
  if p_notification.notification_type = 'registration_existing_account' then
    -- DEV-001 hosted defects: the recipient's own home (they are already signed up).
    return case v_role when 'client' then '/client' else '/attorney/dashboard' end;
  end if;
  if p_notification.notification_type = 'complaint_received' then
    return '/' || v_role || '/complaints';
  end if;
  -- DEV-001 release 6 staging fixes (P3): the attorney's pending item on the Requests page; every other
  -- time-change notice links to the recipient's Consultation (below).
  if p_notification.notification_type = 'time_change_requested' then
    return '/attorney/requests#time-change-' || p_notification.source_event_id::text;
  end if;
  if p_notification.notification_type in (
    'practice_area_information_requested', 'practice_area_request_decided', 'practice_area_status_changed'
  ) then
    -- DEV-001 pass 5: the attorney's own request page, or the practice areas page for a membership event.
    select e.request_id into v_request
    from public.practice_area_request_events as e
    where e.id = p_notification.source_event_id;
    if v_request is null then
      return '/attorney/practice-areas';
    end if;
    return '/attorney/practice-areas/requests/' || v_request::text;
  end if;
  if p_notification.notification_type = 'refund_confirmed' then
    -- DEV-001 release 6 staging fixes (F18): the client's own payment record.
    select a.resource_id into v_request
    from public.audit_events as a
    where a.id = p_notification.source_event_id
      and a.resource_type = 'payment_transaction';
    if v_request is null then
      return null;
    end if;
    return '/client/payments/' || v_request::text;
  end if;
  if p_notification.notification_type = 'payment_review_opened' then
    -- DEV-001 release 6 staging fixes (P4, H-6): the client's own payment record.
    select e.canonical_id into v_request
    from public.reconciliation_exceptions as e
    where e.id = p_notification.source_event_id
      and e.canonical_type = 'payment_transaction';
    if v_request is null then
      return null;
    end if;
    return '/client/payments/' || v_request::text;
  end if;
  if p_notification.notification_type = 'request_withdrawn' then
    -- DEV-001 pass 7: the attorney's own Request page.
    return '/attorney/requests/' || p_notification.source_event_id::text;
  end if;
  if p_notification.notification_type in ('application_submitted', 'application_information_requested') then
    -- DEV-001 pass 7: the attorney's own application status page.
    return '/attorney/application';
  end if;
  if p_notification.notification_type = 'application_status_changed' then
    -- DEV-001 pass 7: the Overview once the event made the profile approved, otherwise the application status page.
    select a.after_snapshot ->> 'profile_state' into v_stage
    from public.audit_events as a
    where a.id = p_notification.source_event_id;
    if v_stage = 'approved' then
      return '/attorney/dashboard';
    end if;
    return '/attorney/application';
  end if;
  v_consultation := public.notification_consultation_of(p_notification);
  if v_consultation is null then
    return null;
  end if;
  return '/' || v_role || '/consultations/' || v_consultation::text;
end;
$function$;

create function public.registration_existing_account_notice(p_email text)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $function$
declare
  v_email text;
  v_user uuid;
  v_audit uuid;
begin
  v_email := lower(btrim(p_email));
  if v_email is null or v_email = '' or char_length(v_email) > 320 then
    return;
  end if;
  select u.id into v_user
  from public.users as u
  join auth.users as au on au.id = u.auth_user_id
  where lower(au.email) = v_email
    and u.account_state = 'active'
  order by u.created_at, u.id
  limit 1;
  if v_user is null then
    return;
  end if;
  -- One notice per account per 24 hours (engineering abuse bound), counted from the notices themselves.
  if exists (
    select 1 from public.notifications as n
    where n.recipient_user_id = v_user
      and n.notification_type = 'registration_existing_account'
      and n.created_at > clock_timestamp() - interval '24 hours'
  ) then
    return;
  end if;
  insert into public.audit_events (
    actor_user_id, actor_type, action_code, resource_type, resource_id,
    before_snapshot, after_snapshot, reason_code, policy_references, jurisdiction_id, occurred_at
  ) values (
    null, 'system', 'registration.existing_account_attempt', 'user', v_user,
    null, jsonb_build_object('notice', 'existing_account'), 'registration_existing_account', null, null, clock_timestamp()
  )
  returning id into v_audit;
  perform public.notification_emit(
    v_user, 'registration_existing_account', 'registration.existing_account_attempt', v_audit
  );
exception
  when others then
    return;
end;
$function$;

revoke all on function public.registration_existing_account_notice(text) from public, anon, authenticated, service_role;
grant execute on function public.registration_existing_account_notice(text) to service_role;

comment on function public.registration_existing_account_notice(text) is
  'DEV-001 hosted defects (service_role only): for an address that already has an active account, one in-app and email notice per account per 24 hours that someone used the address to register; answers nothing, so the registration answer stays the same for every address. Unknown, inactive and rate-limited addresses end silently.';
