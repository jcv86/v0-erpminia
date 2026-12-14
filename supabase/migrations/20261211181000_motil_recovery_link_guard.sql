-- Validate the receipt under a row lock before the existing ledger records it.
-- PostgreSQL and the API hash the same compact UTF-8 JSON array.
CREATE FUNCTION public.motil_recovery_evidence_sha256(VARIADIC fields json[])
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT encode(sha256(convert_to('['||array_to_string(fields,',','null')||']','UTF8')),'hex')
$$;
REVOKE ALL ON FUNCTION public.motil_recovery_evidence_sha256(json[]) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.motil_guard_recovery_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 order_digest text;
 source_digest text;
 proof text[];
 link_note text := NEW.resolution_note;
 evidence_day date := NEW.recovery_started_on;
BEGIN
 IF NEW.recovery_asset_id IS NULL THEN
   RETURN NEW;
 END IF;

 IF TG_OP='UPDATE' THEN
   IF NEW.status='done' THEN
     SELECT e.resolution_note INTO link_note
     FROM public.motil_operational_commitment_events e
     WHERE e.organization_id=NEW.organization_id AND e.commitment_id=NEW.id
       AND e.resolution_note LIKE '[RECOVERY_LINK_V2] %'
       AND e.recovery_after->>'work_order_id'=NEW.recovery_work_order_id::text
       AND e.recovery_after->>'asset_id'=NEW.recovery_asset_id::text
       AND e.recovery_after->>'source_row_id'=NEW.recovery_source_row_id::text
     ORDER BY e.id DESC LIMIT 1;
   ELSIF COALESCE(link_note,'') !~* '^[[:space:]]*\[RECOVERY_(LINK|REVALIDATE)_' THEN
     IF NEW.recovery_work_order_id IS DISTINCT FROM OLD.recovery_work_order_id THEN
       RAISE EXCEPTION 'An explicit recovery link is required to change the work order' USING ERRCODE='40001';
     END IF;
     RETURN NEW;
   END IF;
 END IF;

 proof := regexp_match(split_part(link_note,chr(10),1),
   '^\[RECOVERY_LINK_V2\] (create|revalidate):([a-f0-9]{64}):([a-f0-9]{64})$');
 IF proof IS NULL OR (TG_OP='INSERT' AND proof[1]<>'create') OR
   (TG_OP='UPDATE' AND NEW.status<>'done' AND (proof[1]<>'revalidate' OR NEW.status<>OLD.status)) OR
   length(btrim(substr(link_note,strpos(link_note,chr(10))+1))) NOT BETWEEN 10 AND 1000 OR
   strpos(link_note,chr(10))=0 THEN
   RAISE EXCEPTION 'An explicit recovery link receipt is required' USING ERRCODE='40001';
 END IF;

 SELECT public.motil_recovery_evidence_sha256(to_json(w.title),to_json(w.description),to_json(w.work_type))
 INTO order_digest
 FROM public.maintenance_work_orders w
 WHERE w.id=NEW.recovery_work_order_id AND w.organization_id=NEW.organization_id
   AND w.canonical_asset_id=NEW.recovery_asset_id AND w.created_by IS NOT NULL
   AND w.title<>'' AND w.status NOT IN ('cancelled','canceled','')
   AND (w.title||' '||COALESCE(w.description,'')) !~* '(^|[[:space:]])(demo|uat)([[:space:]]|$)'
 FOR SHARE;
 SELECT public.motil_recovery_evidence_sha256(
   to_json(r.id),to_json(r.row_hash),to_json(r.raw_status),to_json(r.detail),to_json(r.source_sheet),to_json(r.source_row))
 INTO source_digest
 FROM public.maintenance_reported_availability_rows r
 WHERE r.id=NEW.recovery_source_row_id AND r.organization_id=NEW.organization_id
   AND r.canonical_asset_id=NEW.recovery_asset_id AND r.evidence_role='reported'
   AND r.row_hash<>'' AND r.normalized_state='unavailable' AND r.reconciliation_status='matched'
   AND r.validation_status IS DISTINCT FROM 'rejected'
 FOR SHARE;
 IF order_digest IS DISTINCT FROM proof[3] OR source_digest IS DISTINCT FROM proof[2] OR
   (NEW.status<>'done' AND NEW.recovery_source_row_id IS DISTINCT FROM
     public.motil_recovery_observation_v1(NEW.organization_id,NEW.recovery_asset_id,evidence_day,'unavailable')) THEN
   RAISE EXCEPTION 'The recovery report or work order changed' USING ERRCODE='40001';
 END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.motil_guard_recovery_link() FROM PUBLIC,anon,authenticated;

-- Runs after trg_motil_validate_recovery_commitment sets the recovery start date.
CREATE TRIGGER trg_motil_verify_recovery_link BEFORE INSERT OR UPDATE ON public.motil_operational_commitments
 FOR EACH ROW EXECUTE FUNCTION public.motil_guard_recovery_link();
