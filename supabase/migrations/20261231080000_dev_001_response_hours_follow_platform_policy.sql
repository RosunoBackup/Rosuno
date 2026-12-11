-- DEV-001 (owner directive 2026-12-11): attorneys no longer maintain a second, separate schedule of response hours
-- or confirm them. Scheduled-consultation response deadlines, notifications and expiry follow the configured
-- platform timing policy (scheduled_response_hours), exactly as they did once an attorney had confirmed hours; an
-- attorney's earlier recorded hours still apply where they exist. Nothing else changes: the function keeps its
-- signature and result shape, and is replaced in place (create or replace).

create or replace function public.scheduling_attorney_policy(p_attorney uuid, p_jurisdiction uuid, p_at timestamptz)
returns table (
  outcome text,
  policy_version_id uuid,
  prep_s integer,
  rec_s integer,
  grid_min integer,
  verification_s integer,
  response_hours jsonb,
  share_pct integer,
  overnight_floor_s integer,
  overnight_cap_s integer,
  prep_options integer[],
  rec_options integer[],
  notice_options integer[],
  pre_slot_s integer,
  notice_s integer,
  minimum_response_s integer,
  scheduled_ceiling_s integer,
  instant_window_s integer,
  scheduled_reservation_s integer,
  instant_reservation_s integer,
  horizon_days integer,
  join_window_s integer,
  grace_s integer,
  model_s_enabled boolean,
  fit_enabled boolean,
  policy_prep_s integer,
  policy_rec_s integer,
  policy_notice_s integer,
  attorney_hours jsonb,
  hours_confirmed boolean,
  receiving boolean
)
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
#variable_conflict use_column
declare
  m record;
  s public.attorney_scheduling_settings;
  v_prep integer;
  v_rec integer;
  v_notice integer;
  v_hours jsonb;
  v_confirmed boolean;
begin
  select * into m from public.scheduling_model_policy(p_jurisdiction, p_at);
  if m.outcome is distinct from 'selected' or p_attorney is null then
    return query select m.outcome, m.policy_version_id, m.prep_s, m.rec_s, m.grid_min, m.verification_s,
      m.response_hours, m.share_pct, m.overnight_floor_s, m.overnight_cap_s, m.prep_options, m.rec_options,
      m.notice_options, m.pre_slot_s, m.notice_s, m.minimum_response_s, m.scheduled_ceiling_s, m.instant_window_s,
      m.scheduled_reservation_s, m.instant_reservation_s, m.horizon_days, m.join_window_s, m.grace_s,
      coalesce(m.model_s_enabled, false), coalesce(m.fit_enabled, false), m.prep_s, m.rec_s, m.notice_s,
      null::jsonb, false, false;
    return;
  end if;
  select * into s from public.attorney_scheduling_settings as x where x.attorney_id = p_attorney;
  v_prep := m.prep_s;
  v_rec := m.rec_s;
  v_notice := m.notice_s;
  -- An attorney's own choice applies only while it is one of the current policy's options.
  if s.preparation_buffer_seconds is not null and s.preparation_buffer_seconds = any (m.prep_options) then
    v_prep := s.preparation_buffer_seconds;
  end if;
  if s.recovery_buffer_seconds is not null and s.recovery_buffer_seconds = any (m.rec_options) then
    v_rec := s.recovery_buffer_seconds;
  end if;
  if s.minimum_notice_seconds is not null
     and s.minimum_notice_seconds = any (m.notice_options)
     and s.minimum_notice_seconds >= coalesce(m.notice_s, 0) then
    v_notice := s.minimum_notice_seconds;
  end if;
  -- Rosuno manages response hours: unless the attorney recorded their own earlier, the configured platform
  -- policy's response hours apply, so no attorney has a second schedule to keep or a confirmation to make.
  v_confirmed := true;
  v_hours := case
    when s.response_hours_confirmed_at is not null then public.attorney_response_hours_json(p_attorney)
    else m.response_hours
  end;
  return query select m.outcome, m.policy_version_id, v_prep, v_rec, m.grid_min, m.verification_s,
    m.response_hours, m.share_pct, m.overnight_floor_s, m.overnight_cap_s, m.prep_options, m.rec_options,
    m.notice_options, m.pre_slot_s, v_notice, m.minimum_response_s, m.scheduled_ceiling_s, m.instant_window_s,
    m.scheduled_reservation_s, m.instant_reservation_s, m.horizon_days, m.join_window_s, m.grace_s,
    m.model_s_enabled, m.fit_enabled or v_prep is not null or v_rec is not null, m.prep_s, m.rec_s, m.notice_s,
    v_hours, v_confirmed,
    v_hours is not null and v_hours <> '{}'::jsonb and v_hours <> 'null'::jsonb;
end;
$function$;

revoke all on function public.scheduling_attorney_policy(uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;
