-- DEV-001 (booking Review, owner exact-fidelity directive: optional voice memo and documents at checkout).
--
-- The booking flow submits the client's legal matter before its Review (the Referral needs a submitted matter), so
-- the draft-only rule left the Review's voice memo and documents permanently closed. A matter that is submitted and
-- has no Consultation Request yet (the booking Review window) now accepts, and lets the client remove, the voice memo
-- and documents of that matter; once any Request exists for it the matter is closed to materials exactly as before.
-- Nothing else changes: the same functions with the one condition widened (intake_booking_review_open), the same
-- limits, ownership, rate limits, disclosure and audit. Disclosure to the attorney remains only after acceptance.
-- Forward-only; replaces four functions in place and adds one internal helper that no API role can execute.

create or replace function public.intake_booking_review_open(p_intake_id uuid, p_state text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select p_state = 'submitted'
    and not exists (
      select 1 from public.consultation_requests as r where r.intake_id = p_intake_id
    );
$$;
revoke all on function public.intake_booking_review_open(uuid, text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.intake_document_begin(p_intake_id uuid, p_mime_type text, p_byte_size bigint, p_content_digest text)
 RETURNS TABLE(outcome text, resource_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
#variable_conflict use_column
declare
  v_user uuid;
  v_client uuid;
  v_state text;
  v_resource uuid;
  v_max integer;
  v_max_bytes bigint;
begin
  if p_intake_id is null
     or p_mime_type is null
     or p_mime_type not in ('application/pdf', 'image/png', 'image/jpeg')
     or p_byte_size is null
     or p_byte_size not between 1 and 1000000 -- the S3 ceiling; the configured limit is checked below
     or p_content_digest is null
     or p_content_digest collate "C" !~ '^sha256:[0-9a-f]{64}$' then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  select l.user_id, l.client_id into v_user, v_client from public.lock_current_client() as l;
  if v_client is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  select i.state into v_state
  from public.intakes as i
  where i.id = p_intake_id and i.client_id = v_client
  for share;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  v_state := public.intake_expire_if_due(p_intake_id);
  if v_state <> 'draft' and not public.intake_booking_review_open(p_intake_id, v_state) then
    return query select 'not_editable'::text, null::uuid;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('intake_document|' || p_intake_id::text), 7302);
  select d.max_documents, d.max_bytes into v_max, v_max_bytes from public.intake_document_policy as d;
  if p_byte_size > v_max_bytes then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  -- The documents the client keeps count against the limit; every document ever begun on the Intake (removed ones
  -- too, which are retained) is bounded at twice the limit so that removing and re-adding cannot grow storage.
  if (
    select count(*) from public.resources as r
    where r.intake_id = p_intake_id and r.resource_kind = 'intake_document' and r.visibility_state <> 'rejected'
      and not exists (select 1 from public.intake_document_removals as x where x.resource_id = r.id)
  ) >= v_max
  or (
    select count(*) from public.resources as r
    where r.intake_id = p_intake_id and r.resource_kind = 'intake_document' and r.visibility_state <> 'rejected'
  ) >= v_max * 2 then
    return query select 'rate_limited'::text, null::uuid;
    return;
  end if;
  v_resource := gen_random_uuid();
  insert into public.resources (
    id, resource_kind, owner_user_id, intake_id, consultation_id,
    storage_bucket, storage_object_path, mime_type, byte_size, content_digest,
    visibility_state, retention_state
  ) values (
    v_resource, 'intake_document', v_user, p_intake_id, null,
    'rosuno-private-resources', 'resources/' || v_resource::text || '/original',
    p_mime_type, p_byte_size, p_content_digest, 'pending', 'active'
  );
  insert into public.audit_events (
    actor_user_id, actor_type, action_code, resource_type, resource_id,
    before_snapshot, after_snapshot, reason_code, policy_references, jurisdiction_id, occurred_at
  ) values (
    v_user, 'client', 'resource_upload_started', 'resource', v_resource, null,
    jsonb_build_object('resource_kind', 'intake_document', 'visibility_state', 'pending',
      'mime_type', p_mime_type, 'byte_size', p_byte_size),
    null, null, null, statement_timestamp()
  );
  return query select 'created'::text, v_resource;
end;
$function$;

CREATE OR REPLACE FUNCTION public.intake_document_remove(p_resource_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
declare
  v_user uuid;
  v_client uuid;
  v_resource public.resources;
  v_state text;
begin
  if p_resource_id is null then
    return 'not_found';
  end if;
  select l.user_id, l.client_id into v_user, v_client from public.lock_current_client() as l;
  if v_client is null then
    return 'not_found';
  end if;
  select r.* into v_resource
  from public.resources as r
  where r.id = p_resource_id and r.resource_kind = 'intake_document' and r.visibility_state = 'available'
  for share;
  if not found then
    return 'not_found';
  end if;
  select i.state into v_state
  from public.intakes as i
  where i.id = v_resource.intake_id and i.client_id = v_client
  for share;
  if not found then
    return 'not_found';
  end if;
  v_state := public.intake_expire_if_due(v_resource.intake_id);
  if v_state <> 'draft' and not public.intake_booking_review_open(v_resource.intake_id, v_state) then
    return 'not_editable';
  end if;
  if exists (select 1 from public.intake_document_removals as x where x.resource_id = v_resource.id) then
    return 'unchanged';
  end if;
  insert into public.intake_document_removals (resource_id, intake_id, removed_by_user_id)
  values (v_resource.id, v_resource.intake_id, v_user);
  insert into public.audit_events (
    actor_user_id, actor_type, action_code, resource_type, resource_id,
    before_snapshot, after_snapshot, reason_code, policy_references, jurisdiction_id, occurred_at
  ) values (
    v_user, 'client', 'intake_document_removed', 'resource', v_resource.id,
    jsonb_build_object('resource_kind', 'intake_document', 'visibility_state', 'available'),
    jsonb_build_object('removed', true, 'retained', true),
    null, null, null, statement_timestamp()
  );
  return 'removed';
end;
$function$;

CREATE OR REPLACE FUNCTION public.resource_begin_voice_memo(p_intake_id uuid, p_mime_type text, p_byte_size bigint, p_content_digest text, p_duration_seconds integer)
 RETURNS TABLE(outcome text, resource_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
#variable_conflict use_column
declare
  v_user uuid;
  v_client uuid;
  v_state text;
  v_resource uuid;
begin
  if p_intake_id is null
     or p_mime_type is null
     or p_mime_type not in ('audio/webm', 'audio/mp4')
     or p_byte_size is null
     or p_byte_size not between 1 and 1000000
     or p_content_digest is null
     or p_content_digest collate "C" !~ '^sha256:[0-9a-f]{64}$'
     or p_duration_seconds is null
     or p_duration_seconds not between 1 and 60 then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  select l.user_id, l.client_id
  into v_user, v_client
  from public.lock_current_client() as l;
  if v_client is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  select i.state
  into v_state
  from public.intakes as i
  where i.id = p_intake_id
    and i.client_id = v_client
  for share;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  v_state := public.intake_expire_if_due(p_intake_id);
  if v_state <> 'draft' and not public.intake_booking_review_open(p_intake_id, v_state) then
    return query select 'not_editable'::text, null::uuid;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('voice_memo|' || p_intake_id::text), 7301
  );
  if exists (
    select 1
    from public.resources as r
    where r.intake_id = p_intake_id
      and r.resource_kind = 'voice_memo'
      and r.visibility_state = 'available'
  ) then
    return query select 'already_exists'::text, null::uuid;
    return;
  end if;
  if (
    select count(*)
    from public.resources as r
    where r.intake_id = p_intake_id
      and r.resource_kind = 'voice_memo'
  ) >= 10 then
    return query select 'rate_limited'::text, null::uuid;
    return;
  end if;
  v_resource := gen_random_uuid();
  insert into public.resources (
    id, resource_kind, owner_user_id, intake_id, consultation_id,
    storage_bucket, storage_object_path, mime_type, byte_size, content_digest,
    visibility_state, retention_state
  ) values (
    v_resource, 'voice_memo', v_user, p_intake_id, null,
    'rosuno-private-resources', 'resources/' || v_resource::text || '/original',
    p_mime_type, p_byte_size, p_content_digest,
    'pending', 'active'
  );
  insert into public.voice_memos (resource_id, intake_id, duration_seconds)
  values (v_resource, p_intake_id, p_duration_seconds);
  insert into public.audit_events (
    actor_user_id, actor_type, action_code, resource_type, resource_id,
    before_snapshot, after_snapshot, reason_code, policy_references,
    jurisdiction_id, occurred_at
  ) values (
    v_user, 'client', 'resource_upload_started', 'resource', v_resource,
    null,
    jsonb_build_object(
      'resource_kind', 'voice_memo',
      'visibility_state', 'pending',
      'mime_type', p_mime_type,
      'byte_size', p_byte_size,
      'duration_seconds', p_duration_seconds
    ),
    null, null, null, statement_timestamp()
  );
  return query select 'created'::text, v_resource;
end;
$function$;

CREATE OR REPLACE FUNCTION public.resource_finalize_upload(p_resource_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
declare
  v_user uuid;
  v_client uuid;
  v_actor_type text;
  v_resource public.resources;
  v_intake_state text;
  v_stored boolean;
  v_kind text;
  v_consultation uuid;
begin
  if p_resource_id is null then
    return 'not_found';
  end if;
  select r.resource_kind, r.consultation_id into v_kind, v_consultation
  from public.resources as r
  where r.id = p_resource_id;
  if v_kind = 'document' then
    return public.document_finalize_upload(p_resource_id, v_consultation);
  end if;
  v_user := public.lock_current_active_user();
  if v_user is null then
    return 'not_found';
  end if;
  select r.* into v_resource
  from public.resources as r
  where r.id = p_resource_id
    and r.owner_user_id = v_user
  for update;
  if not found then
    return 'not_found';
  end if;
  if v_resource.visibility_state <> 'pending' then
    return 'not_pending';
  end if;
  if v_resource.resource_kind = 'voice_memo' then
    select l.client_id into v_client from public.lock_current_client() as l;
    if v_client is null then
      return 'not_found';
    end if;
    select i.state into v_intake_state
    from public.intakes as i
    where i.id = v_resource.intake_id
      and i.client_id = v_client
    for share;
    if not found then
      return 'not_found';
    end if;
    v_intake_state := public.intake_expire_if_due(v_resource.intake_id);
    if v_intake_state <> 'draft' and not public.intake_booking_review_open(v_resource.intake_id, v_intake_state) then
      return 'not_editable';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('voice_memo|' || v_resource.intake_id::text), 7301
    );
    if exists (
      select 1
      from public.resources as other
      where other.intake_id = v_resource.intake_id
        and other.resource_kind = 'voice_memo'
        and other.visibility_state = 'available'
    ) then
      return 'already_exists';
    end if;
    v_actor_type := 'client';
  elsif v_resource.resource_kind = 'intake_document' then
    -- DEV-001 (booking materials): as the voice memo, while the client's own Intake is a draft.
    select l.client_id into v_client from public.lock_current_client() as l;
    if v_client is null then
      return 'not_found';
    end if;
    select i.state into v_intake_state
    from public.intakes as i
    where i.id = v_resource.intake_id
      and i.client_id = v_client
    for share;
    if not found then
      return 'not_found';
    end if;
    v_intake_state := public.intake_expire_if_due(v_resource.intake_id);
    if v_intake_state <> 'draft' and not public.intake_booking_review_open(v_resource.intake_id, v_intake_state) then
      return 'not_editable';
    end if;
    v_actor_type := 'client';
  elsif v_resource.resource_kind = 'verification_artifact' then
    if public.has_manage_attorney_verification_scope(null, true) is not true then
      return 'denied';
    end if;
    v_actor_type := 'staff';
  elsif v_resource.resource_kind = 'identity_document' then
    -- DEV-001 identity step: the owner (application scope), while the linked item is editable.
    if public.attorney_assurance_met('application') is not true then
      return 'denied';
    end if;
    if not exists (
      select 1
      from public.attorney_identity_item_documents as d
      join public.attorney_identity_items as q on q.id = d.item_id
      where d.resource_id = v_resource.id
        and q.attorney_id in (select p.id from public.attorney_profiles as p where p.user_id = v_user)
        and q.state in ('draft', 'information_requested')
    ) then
      return 'not_editable';
    end if;
    v_actor_type := 'attorney';
  elsif v_resource.resource_kind = 'practice_area_document' then
    -- DEV-001 pass 5: the owner at aal2, while the linked request is editable.
    -- DEV-001 release 6 (DEC-20261201-MFA-ACTIVATION): aal1 too, for a never-enrolled account (application scope).
    if public.attorney_assurance_met('application') is not true then
      return 'denied';
    end if;
    if not exists (
      select 1
      from public.practice_area_request_documents as d
      join public.practice_area_requests as q on q.id = d.request_id
      where d.resource_id = v_resource.id
        and q.attorney_id in (select p.id from public.attorney_profiles as p where p.user_id = v_user)
        and q.state in ('draft', 'information_requested')
    ) then
      return 'not_editable';
    end if;
    v_actor_type := 'attorney';
  else
    return 'not_found';
  end if;
  if to_regclass('storage.objects') is not null then
    execute
      'select exists (select 1 from storage.objects as o where o.bucket_id = $1 and o.name = $2 '
      || 'and o.metadata ->> ''size'' = $3 and o.metadata ->> ''mimetype'' = $4)'
      into v_stored
      using v_resource.storage_bucket, v_resource.storage_object_path,
        v_resource.byte_size::text, v_resource.mime_type;
    if v_stored is not true then
      return 'not_stored';
    end if;
  end if;
  update public.resources
  set visibility_state = 'available'
  where id = v_resource.id;
  insert into public.audit_events (
    actor_user_id, actor_type, action_code, resource_type, resource_id,
    before_snapshot, after_snapshot, reason_code, policy_references,
    jurisdiction_id, occurred_at
  ) values (
    v_user, v_actor_type, 'resource_upload_completed', 'resource', v_resource.id,
    jsonb_build_object('visibility_state', 'pending'),
    jsonb_build_object(
      'resource_kind', v_resource.resource_kind,
      'visibility_state', 'available'
    ),
    null, null, null, statement_timestamp()
  );
  return 'available';
end;
$function$;

