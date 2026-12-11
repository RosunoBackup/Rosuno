-- DEV-001 reliability (owner report 2026-12-11): a Consultation recorded as live whose time has run out (a Consultation
-- with no timing record, accepted before timing terms existed or in a jurisdiction without them, that nobody ended)
-- stayed "in progress" for its client, showed a Join button, kept its attorney busy and showed the client's
-- "accepted" bar for ever. Room availability, the consultation's recorded state, staff review and any financial
-- resolution are separate: only the first and the way participants are shown it change here.
--
-- Replaced forward (create or replace; the same signatures, results, languages, volatilities, security modes and
-- privileges; each body copied from its latest definition with only the marked change):
-- 1. public.consultation_attorney_busy (latest 20261222020000) and public.consultation_attorney_busy_until: a legacy
--    Consultation (no timing record) that has begun and not ended makes its attorney busy only until its nominal end
--    (consultation_nominal_end), never beyond it. Reference (timed) Consultations are unchanged: they already end
--    their busy span at the fixed end plus the room closing grace.
-- 2. public.client_talk_now_consultation (20261206010000): the "accepted" bar is not offered for a Consultation whose
--    nominal end has passed.
-- No state, outcome, payment, record or review item is changed or created: staff decide those through the existing
-- review. Nothing is deleted or completed.

create or replace function public.consultation_attorney_busy(p_attorney uuid, p_except uuid, p_as_of timestamptz)
returns boolean
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
  select p_attorney is not null
    and (
      exists (
        select 1
        from public.consultations as c
        where c.attorney_id = p_attorney
          and c.started_at is not null
          and c.ended_at is null
          and c.id is distinct from p_except
          and not exists (select 1 from public.consultation_timings as t where t.consultation_id = c.id)
          -- DEV-001 reliability: only until its nominal end.
          and coalesce(public.consultation_nominal_end(c.id), 'infinity'::timestamptz)
              > coalesce(p_as_of, clock_timestamp())
      )
      or exists (
        select 1
        from public.consultations as c
        join public.consultation_timings as t on t.consultation_id = c.id
        cross join lateral public.consultation_reference_span(c.id, coalesce(p_as_of, clock_timestamp())) as r
        where c.attorney_id = p_attorney
          and c.state in ('ready', 'live')
          and c.id is distinct from p_except
          and r.busy_now
      )
    );
$function$;

create or replace function public.consultation_attorney_busy_until(p_attorney uuid, p_except uuid, p_as_of timestamptz)
returns timestamptz
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
  select min(u)
  from (
    select public.consultation_nominal_end(c.id) as u
    from public.consultations as c
    where c.attorney_id = p_attorney
      and c.started_at is not null
      and c.ended_at is null
      and c.id is distinct from p_except
      and not exists (select 1 from public.consultation_timings as t where t.consultation_id = c.id)
      and coalesce(public.consultation_nominal_end(c.id), 'infinity'::timestamptz)
          > coalesce(p_as_of, clock_timestamp())
    union all
    select r.busy_until
    from public.consultations as c
    join public.consultation_timings as t on t.consultation_id = c.id
    cross join lateral public.consultation_reference_span(c.id, coalesce(p_as_of, clock_timestamp())) as r
    where c.attorney_id = p_attorney
      and c.state in ('ready', 'live')
      and c.id is distinct from p_except
      and r.busy_now
  ) as x;
$function$;

create or replace function public.client_talk_now_consultation()
returns table (
  request_id uuid,
  consultation_id uuid,
  attorney_display_name text
)
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $function$
  select
    r.id,
    k.id,
    public.discovery_presentable_text(p.display_name)
  from public.users as u
  join public.client_profiles as cp on cp.user_id = u.id
  join public.consultation_requests as r on r.client_id = cp.id
  join public.consultations as k on k.consultation_request_id = r.id and k.client_id = cp.id
  left join public.attorney_profiles as p on p.id = r.selected_attorney_id
  where u.auth_user_id = auth.uid()
    and u.account_state = 'active'
    and r.request_path = 'instant'
    and r.state = 'accepted'
    and k.state in ('created', 'scheduled', 'ready', 'live')
    -- DEV-001 reliability: not once its time has run out.
    and coalesce(public.consultation_nominal_end(k.id), 'infinity'::timestamptz) > clock_timestamp()
  order by r.created_at desc, r.id desc
  limit 1;
$function$;
