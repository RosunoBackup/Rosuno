-- DEV-001 (owner direction): the attorney a booking request is addressed to may open the client's note, voice memo
-- and documents while the request waits for the attorney's answer, not only after acceptance, so the attorney can
-- decide with the materials and prepare. Access stays limited to that one attorney and that one request, still
-- under the platform's disclosure switch and the attorney's recorded confirmation, and still needs the strong
-- sign-in. A request that is declined, expires, is withdrawn or is cancelled no longer opens anything (the state
-- gate is the only change, in the three functions that carry it: 'awaiting_attorney' joins 'accepted'). Forward-only:
-- the same functions with one condition widened; no record is edited.

CREATE OR REPLACE FUNCTION public.request_materials_open(p_user uuid, p_intake_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  select r.id
  from public.attorney_profiles as p
  join public.consultation_requests as r on r.selected_attorney_id = p.id
  join public.request_material_disclosure as d on d.enabled
  join public.request_material_attestations as a
    on a.request_id = r.id and a.attorney_id = p.id and a.attestation_version = d.attestation_version
  where p.user_id = p_user
    and p.profile_state = 'approved'
    and public.current_session_aal2() is true
    and r.intake_id = p_intake_id
    and r.state in ('awaiting_attorney', 'accepted')
  limit 1;
$function$;

create or replace function public.attorney_request_materials_state(p_request_id uuid)
returns table (state text, attestation_version text, attested_at timestamptz)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $function$
  select
    case
      when not d.enabled then 'locked'
      when a.request_id is null or a.attestation_version is distinct from d.attestation_version
        then 'attestation_required'
      else 'open'
    end,
    d.attestation_version,
    case when a.attestation_version is not distinct from d.attestation_version then a.attested_at end
  from public.attorney_profiles as p
  join public.users as u on u.id = p.user_id
  join public.consultation_requests as r on r.selected_attorney_id = p.id
  cross join public.request_material_disclosure as d
  left join public.request_material_attestations as a on a.request_id = r.id and a.attorney_id = p.id
  where r.id = p_request_id
    and u.auth_user_id = auth.uid()
    and u.account_state = 'active'
    and p.profile_state = 'approved'
    and public.current_session_aal2() is true
    and r.state in ('awaiting_attorney', 'accepted');
$function$;

create or replace function public.attorney_attest_request_materials(p_request_id uuid, p_version text)
returns text
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '3s'
as $function$
declare
  v_user uuid;
  v_attorney uuid;
  v_enabled boolean;
  v_version text;
  v_held text;
begin
  if p_request_id is null or p_version is null or p_version !~ '^[a-z0-9][a-z0-9_.-]{0,31}$' then
    return 'invalid';
  end if;
  select u.id, p.id into v_user, v_attorney
  from public.attorney_profiles as p
  join public.users as u on u.id = p.user_id
  join public.consultation_requests as r on r.selected_attorney_id = p.id
  where r.id = p_request_id
    and u.auth_user_id = auth.uid()
    and u.account_state = 'active'
    and p.profile_state = 'approved'
    and public.current_session_aal2() is true
    and r.state in ('awaiting_attorney', 'accepted')
  for share of r;
  if v_user is null then
    return 'denied';
  end if;
  select d.enabled, d.attestation_version into v_enabled, v_version from public.request_material_disclosure as d;
  if not v_enabled or v_version is distinct from p_version then
    return 'unavailable';
  end if;
  select a.attestation_version into v_held from public.request_material_attestations as a
  where a.request_id = p_request_id;
  if v_held = p_version then
    return 'unchanged';
  end if;
  insert into public.request_material_attestations (request_id, attorney_id, attestation_version)
  values (p_request_id, v_attorney, p_version)
  on conflict (request_id) do update
    set attestation_version = excluded.attestation_version, attested_at = clock_timestamp();
  perform public.scheduling_audit(
    v_user, 'attorney', 'request_materials.attest', 'consultation_request', p_request_id, null,
    jsonb_build_object('attestation_version', p_version), null
  );
  return 'attested';
end;
$function$;
