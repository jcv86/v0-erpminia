-- Extend the existing operational commitment ledger. No seeds, no OT or inventory writes.
ALTER TABLE public.motil_operational_commitments
  ADD COLUMN IF NOT EXISTS recovery_asset_id uuid,
  ADD COLUMN IF NOT EXISTS recovery_work_order_id uuid REFERENCES public.maintenance_work_orders(id),
  ADD COLUMN IF NOT EXISTS recovery_source_row_id uuid REFERENCES public.maintenance_reported_availability_rows(id),
  ADD COLUMN IF NOT EXISTS recovery_restriction text,
  ADD COLUMN IF NOT EXISTS recovery_area text,
  ADD COLUMN IF NOT EXISTS recovery_original_due_date date,
  ADD COLUMN IF NOT EXISTS recovery_started_on date,
  ADD COLUMN IF NOT EXISTS recovery_reschedules integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recovery_revision integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recovery_return_row_id uuid REFERENCES public.maintenance_reported_availability_rows(id),
  ADD COLUMN IF NOT EXISTS recovery_return_on date,
  ADD COLUMN IF NOT EXISTS recovery_confirmed_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS motil_recovery_one_open_asset_idx
 ON public.motil_operational_commitments(organization_id,recovery_asset_id)
 WHERE recovery_asset_id IS NOT NULL AND status <> 'done';
CREATE UNIQUE INDEX IF NOT EXISTS motil_recovery_source_once_idx
 ON public.motil_operational_commitments(organization_id,recovery_source_row_id)
 WHERE recovery_asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS motil_recovery_due_idx
 ON public.motil_operational_commitments(organization_id,due_date,status)
 WHERE recovery_asset_id IS NOT NULL;

ALTER TABLE public.motil_operational_commitment_events
 ADD COLUMN IF NOT EXISTS recovery_before jsonb,
 ADD COLUMN IF NOT EXISTS recovery_after jsonb;

-- A report is eligible only if its asset identity and exact source are unambiguous.
-- A return requires a current official available snapshot, not a closed OT.
CREATE OR REPLACE FUNCTION public.motil_recovery_observation_v1(
 p_organization_id uuid,p_asset_id uuid,p_day date,p_state text
) RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH sources AS (
   SELECT s.id,s.mine,s.status,s.is_current,s.source_manifest_id
   FROM public.maintenance_reported_availability_sources s
   WHERE s.organization_id=p_organization_id AND s.reported_date=p_day
     AND (s.status='review_required' OR (s.status='official_source' AND s.is_current))
 ), observations AS (
   SELECT r.id,r.normalized_state,r.availability_classification,r.reconciliation_status,
     r.validation_status,r.source_payload,s.id AS source_id,s.mine,s.status,s.is_current,s.source_manifest_id
   FROM public.maintenance_reported_availability_rows r
   JOIN sources s ON s.id=r.source_id
   WHERE r.organization_id=p_organization_id AND r.canonical_asset_id=p_asset_id
     AND r.evidence_role='reported' AND r.validation_status IS DISTINCT FROM 'rejected'
 ), candidate AS (
   SELECT o.id FROM observations o
   JOIN public.motil_email_source_manifest m ON m.id=o.source_manifest_id
     AND m.organization_id=p_organization_id AND m.download_state='downloaded'
   WHERE p_state IN ('unavailable','available') AND o.normalized_state=p_state
     AND o.reconciliation_status='matched'
     AND (SELECT count(*) FROM observations)=1
     AND (SELECT count(*) FROM sources s WHERE s.mine=o.mine)=1
     AND (p_state='unavailable' OR (o.status='official_source' AND o.is_current
       AND o.validation_status='valid' AND o.availability_classification='available'
       AND COALESCE(o.source_payload->>'location_review_required','false')='false'))
 )
 SELECT id FROM candidate LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.motil_recovery_observation_v1(uuid,uuid,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.motil_recovery_observation_v1(uuid,uuid,date,text) TO service_role;

-- Guard every path into the shared ledger, including its older generic API.
CREATE OR REPLACE FUNCTION public.motil_validate_recovery_commitment()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 local_day date := (now() AT TIME ZONE 'America/Santiago')::date;
 actor uuid := COALESCE(NEW.updated_by_profile_id,NEW.created_by_profile_id);
 changed_schedule boolean := false;
BEGIN
 IF NEW.recovery_asset_id IS NULL THEN
   IF TG_OP='UPDATE' AND OLD.recovery_asset_id IS NOT NULL THEN
     RAISE EXCEPTION 'Recovery identity is immutable' USING ERRCODE='22023';
   END IF;
   IF NEW.source_reference LIKE 'recovery:%' OR NEW.recovery_source_row_id IS NOT NULL OR NEW.recovery_return_row_id IS NOT NULL THEN
     RAISE EXCEPTION 'Recovery requires an asset and evidence' USING ERRCODE='22023';
   END IF;
   RETURN NEW;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.organization_id=NEW.organization_id AND p.id=actor AND p.status='active') THEN
   RAISE EXCEPTION 'Recovery actor is not active in this organization' USING ERRCODE='42501';
 END IF;
 IF NEW.recovery_source_row_id IS NULL OR NEW.due_date IS NULL OR
   NEW.recovery_restriction IS NULL OR length(btrim(NEW.recovery_restriction)) NOT BETWEEN 3 AND 160 OR
   NEW.recovery_area IS NULL OR NEW.recovery_area NOT IN ('Mantenimiento','Bodega','Compras') OR
   NEW.domain IS DISTINCT FROM (CASE NEW.recovery_area WHEN 'Bodega' THEN 'warehouse' WHEN 'Compras' THEN 'coordination' ELSE 'maintenance' END) OR
   NEW.source_reference IS DISTINCT FROM ('recovery:'||NEW.recovery_asset_id::text||':'||NEW.recovery_source_row_id::text) THEN
   RAISE EXCEPTION 'Incomplete recovery commitment' USING ERRCODE='22023';
 END IF;
 IF NEW.recovery_work_order_id IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM public.maintenance_work_orders w WHERE w.id=NEW.recovery_work_order_id
     AND w.organization_id=NEW.organization_id AND w.canonical_asset_id=NEW.recovery_asset_id
 ) THEN
   RAISE EXCEPTION 'Work order is not linked to this equipment' USING ERRCODE='22023';
 END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.status<>'open' OR NEW.due_date<local_day OR
     NEW.recovery_source_row_id IS DISTINCT FROM public.motil_recovery_observation_v1(NEW.organization_id,NEW.recovery_asset_id,local_day,'unavailable') OR
     NOT EXISTS(SELECT 1 FROM public.canonical_assets_current a WHERE a.organization_id=NEW.organization_id AND a.id=NEW.recovery_asset_id AND a.is_active) THEN
     RAISE EXCEPTION 'Current recovery evidence or due date changed' USING ERRCODE='40001';
   END IF;
   NEW.recovery_original_due_date:=NEW.due_date;
   NEW.recovery_started_on:=local_day;
   NEW.recovery_revision:=1;
   NEW.recovery_reschedules:=0;
 ELSE
   IF OLD.recovery_asset_id IS NULL OR OLD.status='done' OR
     ROW(NEW.organization_id,NEW.recovery_asset_id,NEW.recovery_source_row_id,NEW.recovery_started_on,NEW.recovery_original_due_date,NEW.source_reference,NEW.created_by_profile_id,NEW.created_at)
       IS DISTINCT FROM ROW(OLD.organization_id,OLD.recovery_asset_id,OLD.recovery_source_row_id,OLD.recovery_started_on,OLD.recovery_original_due_date,OLD.source_reference,OLD.created_by_profile_id,OLD.created_at) THEN
     RAISE EXCEPTION 'Recovery basis and completed receipts cannot be overwritten' USING ERRCODE='40001';
   END IF;
   changed_schedule:=ROW(NEW.due_date,NEW.assignee_profile_id,NEW.recovery_work_order_id,NEW.recovery_restriction,NEW.recovery_area)
     IS DISTINCT FROM ROW(OLD.due_date,OLD.assignee_profile_id,OLD.recovery_work_order_id,OLD.recovery_restriction,OLD.recovery_area);
   IF changed_schedule AND (NEW.status='done' OR (NEW.due_date IS DISTINCT FROM OLD.due_date AND NEW.due_date<local_day) OR length(btrim(COALESCE(NEW.resolution_note,'')))<10) THEN
     RAISE EXCEPTION 'Reprogramming requires a future/current date and human reason' USING ERRCODE='22023';
   END IF;
   NEW.recovery_revision:=OLD.recovery_revision+1;
   NEW.recovery_reschedules:=OLD.recovery_reschedules+CASE WHEN NEW.due_date IS DISTINCT FROM OLD.due_date THEN 1 ELSE 0 END;
 END IF;
 IF NEW.status='done' THEN
   IF TG_OP<>'UPDATE' OR NEW.recovery_return_row_id IS NULL OR local_day<=NEW.recovery_started_on OR
     length(btrim(COALESCE(NEW.resolution_note,'')))<10 OR
     NEW.recovery_return_row_id IS DISTINCT FROM public.motil_recovery_observation_v1(NEW.organization_id,NEW.recovery_asset_id,local_day,'available') THEN
     RAISE EXCEPTION 'A later validated available report and human confirmation are required' USING ERRCODE='40001';
   END IF;
   NEW.recovery_return_on:=local_day;
   NEW.recovery_confirmed_at:=now();
 ELSE
   IF NEW.recovery_return_row_id IS NOT NULL OR NEW.recovery_return_on IS NOT NULL OR NEW.recovery_confirmed_at IS NOT NULL THEN
     RAISE EXCEPTION 'Return receipt requires explicit completion' USING ERRCODE='22023';
   END IF;
 END IF;
 NEW.updated_at:=now();
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.motil_validate_recovery_commitment() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.motil_validate_recovery_commitment() TO service_role;
DROP TRIGGER IF EXISTS trg_motil_validate_recovery_commitment ON public.motil_operational_commitments;
CREATE TRIGGER trg_motil_validate_recovery_commitment BEFORE INSERT OR UPDATE ON public.motil_operational_commitments
 FOR EACH ROW EXECUTE FUNCTION public.motil_validate_recovery_commitment();

-- Keep the original audit ledger and record the before/after schedule and receipt.
CREATE OR REPLACE FUNCTION public.motil_track_operational_commitment()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE
 before_snapshot jsonb := NULL;
 after_snapshot jsonb := NULL;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=NEW.assignee_profile_id AND p.organization_id=NEW.organization_id AND p.status='active')
 OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=NEW.created_by_profile_id AND p.organization_id=NEW.organization_id AND p.status='active') THEN
   RAISE EXCEPTION 'Commitment actor or assignee does not belong to the same active organization';
 END IF;
 IF NEW.recovery_asset_id IS NOT NULL THEN
   after_snapshot:=jsonb_build_object('asset_id',NEW.recovery_asset_id,'work_order_id',NEW.recovery_work_order_id,
     'source_row_id',NEW.recovery_source_row_id,'assignee_profile_id',NEW.assignee_profile_id,'due_date',NEW.due_date,
     'restriction',NEW.recovery_restriction,'area',NEW.recovery_area,
     'original_due_date',NEW.recovery_original_due_date,'revision',NEW.recovery_revision,'reschedules',NEW.recovery_reschedules,
     'return_row_id',NEW.recovery_return_row_id,'return_on',NEW.recovery_return_on,'confirmed_at',NEW.recovery_confirmed_at);
   IF TG_OP='UPDATE' THEN
     before_snapshot:=jsonb_build_object('asset_id',OLD.recovery_asset_id,'work_order_id',OLD.recovery_work_order_id,
       'source_row_id',OLD.recovery_source_row_id,'assignee_profile_id',OLD.assignee_profile_id,'due_date',OLD.due_date,
       'restriction',OLD.recovery_restriction,'area',OLD.recovery_area,
       'original_due_date',OLD.recovery_original_due_date,'revision',OLD.recovery_revision,'reschedules',OLD.recovery_reschedules,
       'return_row_id',OLD.recovery_return_row_id,'return_on',OLD.recovery_return_on,'confirmed_at',OLD.recovery_confirmed_at);
   END IF;
 END IF;
 IF TG_OP='UPDATE' AND NEW.status=OLD.status AND NEW.resolution_note IS NOT DISTINCT FROM OLD.resolution_note
   AND after_snapshot IS NOT DISTINCT FROM before_snapshot THEN RETURN NEW; END IF;
 INSERT INTO public.motil_operational_commitment_events
   (commitment_id,organization_id,actor_profile_id,previous_status,status,resolution_note,recovery_before,recovery_after)
 VALUES (NEW.id,NEW.organization_id,COALESCE(NEW.updated_by_profile_id,NEW.created_by_profile_id),
   CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.status END,NEW.status,NEW.resolution_note,before_snapshot,after_snapshot);
 RETURN NEW;
END;
$$;
