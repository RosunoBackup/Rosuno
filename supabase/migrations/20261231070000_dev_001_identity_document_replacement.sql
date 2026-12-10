-- DEV-001 (the attorney application redesign): replacing an identity document.
--
-- resource_begin_identity_document marked the side's previous file "rejected", but the resource record guard allows
-- an available resource to leave that state by deletion only, so a replacement always failed after the first file
-- (the applicant could never replace a document they had added). The previous file is now unlinked from the item
-- instead: kept as the record, no longer shown or counted, which is what the earlier comment ("kept, no longer
-- shown") intended.
--
-- Forward-only; no table changes; no policy value, no jurisdiction or requirement content.

CREATE OR REPLACE FUNCTION public.resource_begin_identity_document(p_item uuid, p_side text, p_mime_type text, p_byte_size bigint, p_content_digest text)
 RETURNS TABLE(outcome text, resource_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '3s'
AS $function$
#variable_conflict use_column
declare
  v_profile public.attorney_profiles;
  v_item public.attorney_identity_items;
  v_req public.identity_requirements;
  v_resource uuid;
  v_back boolean;
begin
  if p_item is null or p_side is null or p_side not in ('front', 'back')
     or p_mime_type is null or p_mime_type not in ('application/pdf', 'image/png', 'image/jpeg')
     or p_byte_size is null or p_byte_size not between 1 and 1000000
     or p_content_digest is null or p_content_digest collate "C" !~ '^sha256:[0-9a-f]{64}$' then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  v_profile := public.lock_current_attorney_profile_preactivation(false, 'application');
  if v_profile.id is null or v_profile.profile_state in ('suspended', 'removed') then
    return query select 'denied'::text, null::uuid;
    return;
  end if;
  select * into v_item from public.attorney_identity_items as i
  where i.id = p_item and i.attorney_id = v_profile.id for no key update;
  if not found then
    return query select 'denied'::text, null::uuid;
    return;
  end if;
  if v_item.state not in ('draft', 'information_requested') then
    return query select 'locked'::text, null::uuid;
    return;
  end if;
  select * into v_req from public.identity_requirements as q where q.jurisdiction_id = v_item.jurisdiction_id;
  select coalesce((t.value ->> 'back_required')::boolean, false) into v_back
  from jsonb_array_elements(v_req.id_types) as t(value) where t.value ->> 'code' = v_item.id_type;
  if p_side = 'back' and coalesce(v_back, false) is not true then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  -- DEV-001 (the application redesign): a new file for a side replaces the previous one. The previous resource is
  -- kept as it is (the record guard allows a resource to leave "available" only by deletion) and is no longer linked
  -- to the item, so it is no longer shown or counted.
  delete from public.attorney_identity_item_documents as d
  where d.item_id = v_item.id and d.side = p_side;
  v_resource := gen_random_uuid();
  insert into public.resources (
    id, resource_kind, owner_user_id, intake_id, consultation_id,
    storage_bucket, storage_object_path, mime_type, byte_size, content_digest, visibility_state, retention_state
  ) values (
    v_resource, 'identity_document', v_profile.user_id, null, null,
    'rosuno-private-resources', 'resources/' || v_resource::text || '/original',
    p_mime_type, p_byte_size, p_content_digest, 'pending', 'active'
  );
  insert into public.attorney_identity_item_documents (resource_id, item_id, side) values (v_resource, v_item.id, p_side);
  perform public.scheduling_audit(v_profile.user_id, 'attorney', 'resource_upload_started', 'resource', v_resource,
    null, jsonb_build_object('resource_kind', 'identity_document', 'side', p_side, 'mime_type', p_mime_type, 'byte_size', p_byte_size), null);
  return query select 'created'::text, v_resource;
end;
$function$;
