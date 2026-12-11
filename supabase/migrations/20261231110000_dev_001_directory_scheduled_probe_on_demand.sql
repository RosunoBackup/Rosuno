-- DEV-001 reliability (owner report 2026-12-11, hosted measurement): the signed-in and public directory took 4-8 s
-- on Staging because discovery_presented_set_filtered searched every listed attorney's whole booking horizon
-- (booking_first_start, about 240 ms each on the Staging compute) on every view, for a flag no page shows. It is now
-- read only when p_availability is 'scheduled' (where it decides the result); for 'any' and 'instant' the column
-- has_scheduled_availability is false. Replaced forward (create or replace): the same signature, columns, language,
-- volatility, security mode and privileges; the body is the one of 20261214010000 with only the marked change.
-- No record, state, price, eligibility or listing rule is changed.

create or replace function public.discovery_presented_set_filtered(
  p_jurisdiction uuid,
  p_practice_area uuid,
  p_availability text,
  p_referral uuid,
  p_modality text,
  p_duration_minutes integer,
  p_max_listed_price_minor bigint
)
returns table (
  attorney_id uuid,
  display_name text,
  headline text,
  years_experience smallint,
  presentable boolean,
  passes_practice_area boolean,
  available_now boolean,
  has_scheduled_availability boolean,
  passes_availability boolean,
  passes_offer boolean,
  display_position integer
)
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $function$
#variable_conflict use_column
declare
  v_now timestamptz := clock_timestamp();
  -- DEV-001 pass 6: the client's offer refinements and the policies they are read against.
  v_refined boolean := num_nonnulls(p_modality, p_duration_minutes, p_max_listed_price_minor) > 0;
  v_platform jsonb;
  v_currency text;
begin
  -- DEV-001 pass 6: a malformed refinement presents nobody.
  if (p_modality is not null and p_modality collate "C" !~ '^[a-z][a-z0-9_]{1,31}$')
     or (p_duration_minutes is not null and p_duration_minutes not between 1 and 1440)
     or (p_max_listed_price_minor is not null
         and p_max_listed_price_minor not between 1 and 1000000000000) then
    return;
  end if;
  -- DEV-001 pass 6: a refinement is read against the selected platform and jurisdiction fee policies; without
  -- both, or for a modality or duration the platform does not permit, nobody is presented (never broadened).
  -- DEV-001 release 6 (pass 17b2): both are read for every call (the bookable start reads them too).
  select x.parameters into v_platform
  from public.pricing_platform_policy(v_now) as x
  where x.outcome = 'selected';
  select f.parameters ->> 'currency_code' into v_currency
  from public.pricing_fee_policy(p_jurisdiction, v_now) as f
  where f.outcome = 'selected';
  if v_refined then
    if v_platform is null
       or v_currency is null
       or (p_modality is not null and not ((v_platform -> 'permitted_modalities') ? p_modality))
       or (p_duration_minutes is not null
           and not ((v_platform -> 'permitted_durations_minutes') @> to_jsonb(p_duration_minutes))) then
      return;
    end if;
  end if;
  -- MVP-001 S11 (MB section 22): a jurisdiction on the waitlist presents nobody.
  -- DEV-001 release 5: nor a restricted or suspended one.
  if p_jurisdiction is null
     or public.jurisdiction_marketplace_closed(p_jurisdiction)
     or p_availability is null
     or p_availability not in ('any', 'instant', 'scheduled')
     or (p_practice_area is not null
         and not exists (
           select 1 from public.practice_areas as a where a.id = p_practice_area and a.active
         )) then
    return;
  end if;
  return query
  with candidates as (
    select p.id, p.display_name, p.headline, p.years_experience
    from public.attorney_profiles as p
    join public.users as u on u.id = p.user_id
    where p.profile_state = 'approved'
      and u.account_state = 'active'
      -- DEV-001 release 6 (DEC-20261201-MFA-ACTIVATION): listed only with a recorded second factor.
      and u.mfa_enrolled_at is not null
      -- DEV-001 release 6 (pass 18a, owner decision register row 38): listed only once the attorney has gone live.
      and public.attorney_marketplace_live(p.id)
      and exists (
        select 1 from public.licenses as l
        where l.attorney_id = p.id and l.jurisdiction_id = p_jurisdiction
      )
    order by p.id
    limit 500
  ),
  eligible as (
    select c.*
    from candidates as c
    where case
      when p_referral is null then
        (public.eligibility_assessment(c.id, p_jurisdiction, null, v_now) ->> 'result') = 'eligible'
      else exists (
        select 1 from public.referral_eligible_pool_entries as e
        where e.referral_id = p_referral and e.attorney_id = c.id
      )
    end
  ),
  flagged as (
    select
      e.id,
      e.display_name,
      e.headline,
      e.years_experience,
      public.discovery_presentable_text(e.display_name) is not null as presentable,
      (p_practice_area is null
       or (public.practice_area_membership_current(e.id, p_jurisdiction, p_practice_area, v_now)
           and (public.eligibility_assessment(e.id, p_jurisdiction, p_practice_area, v_now) ->> 'result')
               = 'eligible')) as passes_practice_area,
      public.discovery_available_now(e.id) as available_now,
      -- DEV-001 reliability (owner report 2026-12-11): a bookable start in the horizon (not an offered window) is
      -- read only when the scheduled filter asks for it. It costs a search of the whole horizon per attorney and no
      -- page shows the flag, so every other view no longer pays for it; the column is false unless the filter is
      -- 'scheduled'.
      case
        when p_availability = 'scheduled'
          then public.booking_first_start(e.id, p_jurisdiction, v_platform, v_currency, v_now) is not null
        else false
      end as has_scheduled,
      (not v_refined
       or public.discovery_offer_passes(
            e.id, p_jurisdiction, v_currency, v_platform,
            p_modality, p_duration_minutes, p_max_listed_price_minor, v_now
          )) as passes_offer
    from eligible as e
  ),
  judged as (
    select
      f.*,
      (p_availability = 'any'
       or (p_availability = 'instant' and f.available_now)
       or (p_availability = 'scheduled' and f.has_scheduled)) as passes_availability
    from flagged as f
  ),
  ordered as (
    select
      j.id,
      row_number() over (
        order by lower(j.display_name) collate "C", j.display_name collate "C", j.id
      )::integer as position
    from judged as j
    where j.presentable and j.passes_practice_area and j.passes_availability and j.passes_offer
  )
  select
    j.id,
    j.display_name,
    j.headline,
    j.years_experience,
    j.presentable,
    j.passes_practice_area,
    j.available_now,
    j.has_scheduled,
    j.passes_availability,
    j.passes_offer,
    o.position
  from judged as j
  left join ordered as o on o.id = j.id
  order by o.position nulls last, j.id;
end;
$function$;
