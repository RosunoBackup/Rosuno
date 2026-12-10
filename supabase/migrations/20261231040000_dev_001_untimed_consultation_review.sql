-- DEV-001 hosted defects (owner report 2026-12-10): a Consultation that is ready or live with no consultation_timings
-- record (an older Consultation, accepted before timing terms were recorded, or in a jurisdiction whose timing was not
-- configured) is never advanced, ended or flagged by consultation_timing_sweep, which only visits Consultations that
-- have a timing record. Such a Consultation stayed live indefinitely, kept its attorney busy, and stayed joinable.
--
-- This opens the existing consultation_timing_review item for each such Consultation (idempotent, high severity,
-- minimized evidence), audits it and tells the participants, exactly as consultation_flag_review does for a timed one.
-- No outcome is decided, no state is changed, no payment is touched, nothing is deleted or completed: staff decide
-- through the existing review. The only constant is a five-minute grace so that a Consultation being created in
-- this very moment is never flagged (an engineering race guard, not a policy value).

create function public.consultation_untimed_review_sweep()
returns integer
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
set lock_timeout = '3s'
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_c record;
  v_jurisdiction uuid;
  v_exception uuid;
  v_client uuid;
  v_attorney uuid;
  v_opened integer := 0;
begin
  for v_c in
    select c.id, c.state, c.request_path, c.client_id, c.attorney_id, c.consultation_request_id,
           c.created_at, c.started_at
    from public.consultations as c
    where c.state in ('ready', 'live')
      and c.updated_at < v_now - interval '5 minutes'
      and not exists (select 1 from public.consultation_timings as t where t.consultation_id = c.id)
      and not exists (
        select 1 from public.reconciliation_exceptions as e
        where e.exception_type = 'consultation_timing_review'
          and e.source_type = 'consultation'
          and e.source_id = c.id
      )
    order by c.created_at, c.id
    limit 100
  loop
    begin
      select f.jurisdiction_id into v_jurisdiction
      from public.consultation_requests as q join public.referrals as f on f.id = q.referral_id
      where q.id = v_c.consultation_request_id;
      v_exception := public.decision_open_review(
        'consultation_timing_review', 'consultation', v_c.id, 'high', v_jurisdiction,
        jsonb_build_object(
          'rule', 'no_timing_record',
          'flagged_at', v_now,
          'state', v_c.state,
          'request_path', v_c.request_path,
          'created_at', v_c.created_at,
          'started_at', v_c.started_at
        )
      );
      if v_exception is not null then
        perform public.decision_audit(
          null, 'system', 'consultation.review_flagged', 'consultation', v_c.id,
          null,
          jsonb_build_object('rule', 'no_timing_record', 'flagged_at', v_now, 'reconciliation_exception_id', v_exception),
          'no_timing_record', null, v_jurisdiction
        );
        select cp.user_id into v_client from public.client_profiles as cp where cp.id = v_c.client_id;
        select ap.user_id into v_attorney from public.attorney_profiles as ap where ap.id = v_c.attorney_id;
        perform public.notification_emit(v_client, 'consultation_flagged', 'consultation.review_flagged', v_c.id);
        perform public.notification_emit(v_attorney, 'consultation_flagged', 'consultation.review_flagged', v_c.id);
        v_opened := v_opened + 1;
      end if;
    exception
      when others then
        null;
    end;
  end loop;
  return v_opened;
end;
$function$;

revoke all on function public.consultation_untimed_review_sweep() from public, anon, authenticated, service_role;

comment on function public.consultation_untimed_review_sweep() is
  'DEV-001 hosted defects (internal): opens the one consultation_timing_review item (rule no_timing_record) for each ready or live Consultation that has no timing record and has not changed for five minutes. Idempotent. Decides no outcome, changes no state, touches no payment.';

do $scheduler$
begin
  if not exists (
    select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron'
  ) then
    raise notice 'pg_cron is not available: no untimed consultation review schedule registered';
    return;
  end if;
  execute 'create extension if not exists pg_cron with schema pg_catalog';
  execute $unschedule$
    select cron.unschedule(j.jobid)
    from cron.job as j
    where j.jobname = 'rosuno_untimed_consultation_review'
  $unschedule$;
  execute $schedule$
    select cron.schedule(
      'rosuno_untimed_consultation_review',
      '* * * * *',
      'select public.consultation_untimed_review_sweep();'
    )
  $schedule$;
end;
$scheduler$;
