-- Dynamic, read-only links between existing report rows and WhatsApp evidence.
-- The source date of a message is not proof of an operational event date.
-- No canonical data, approvals, documents or source records are modified.
CREATE OR REPLACE FUNCTION public.motil_whatsapp_excel_report_links_v1(
  p_organization_id uuid, p_asset_id uuid DEFAULT NULL
) RETURNS TABLE (
  organization_id uuid, report_row_id uuid, report_source_id uuid, asset_id uuid,
  reported_date date, message_id bigint, message_date date, match_basis text,
  reconciliation_status text, changes_canonical_state boolean
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
WITH report_rows AS (
  SELECT r.organization_id, r.id AS report_row_id, s.id AS report_source_id,
    r.canonical_asset_id AS asset_id, s.reported_date
  FROM public.maintenance_reported_availability_rows r
  JOIN public.maintenance_reported_availability_sources s
    ON s.id=r.source_id AND s.organization_id=r.organization_id
  JOIN public.motil_email_source_manifest e
    ON e.id=s.source_manifest_id AND e.organization_id=s.organization_id
   AND e.download_state='downloaded'
  WHERE r.organization_id=p_organization_id
    AND (p_asset_id IS NULL OR r.canonical_asset_id=p_asset_id)
    AND r.evidence_role='reported' AND r.reconciliation_status='matched'
    AND r.validation_status<>'rejected' AND r.canonical_asset_id IS NOT NULL
    AND (s.status='review_required' OR (s.status='official_source' AND s.is_current))
    AND s.reported_date BETWEEN ((now() AT TIME ZONE 'America/Santiago')::date-29)
      AND (now() AT TIME ZONE 'America/Santiago')::date
), asset_days AS (
  SELECT DISTINCT r.organization_id,r.asset_id,r.reported_date FROM report_rows r
), plates AS (
  SELECT a.organization_id,a.id AS asset_id,
    upper(regexp_replace(a.license_plate,'[^A-Za-z0-9]','','g')) AS plate
  FROM public.canonical_assets_current a
  WHERE a.organization_id=p_organization_id AND a.is_active IS TRUE
), unique_plates AS (
  SELECT p.organization_id,p.plate,(array_agg(p.asset_id))[1] AS asset_id
  FROM plates p WHERE p.plate ~ '^[A-Z]{2,4}[0-9]{2,4}$'
  GROUP BY p.organization_id,p.plate HAVING count(*)=1
), source_messages AS (
  SELECT m.organization_id,m.id AS message_id,m.occurred_at,m.body,
    (m.occurred_at AT TIME ZONE 'America/Santiago')::date AS message_date
  FROM public.motil_whatsapp_messages m
  JOIN public.motil_whatsapp_groups g ON g.id=m.group_id AND g.organization_id=m.organization_id
  WHERE m.organization_id=p_organization_id AND g.enabled IS TRUE
    AND m.occurred_at >=
      (((now() AT TIME ZONE 'America/Santiago')::date-29)::timestamp AT TIME ZONE 'America/Santiago')
    AND m.occurred_at<=now()
), text_candidates AS (
  SELECT DISTINCT m.organization_id,p.asset_id,m.message_date AS reported_date,
    m.message_id,m.message_date,'plate_and_message_date'::text AS match_basis,2 AS priority
  FROM source_messages m
  CROSS JOIN LATERAL regexp_matches(upper(m.body),
    '(?<![A-Z0-9])([A-Z]{2,4})[- ]?([0-9]{2,4})(?![A-Z0-9])','g') AS token
  JOIN unique_plates p ON p.organization_id=m.organization_id AND p.plate=token[1]||token[2]
  JOIN asset_days d ON d.organization_id=p.organization_id AND d.asset_id=p.asset_id
    AND d.reported_date=m.message_date
), activity_candidates AS (
  SELECT DISTINCT d.organization_id,d.asset_id,d.reported_date,m.message_id,m.message_date,
    'registered_activity_date'::text AS match_basis,1 AS priority
  FROM asset_days d
  JOIN public.motil_whatsapp_asset_360_history_v1 w ON w.organization_id=d.organization_id
    AND w.asset_id=d.asset_id AND w.operation_date=d.reported_date
    AND w.review_status NOT IN ('rejected','dismissed')
  JOIN source_messages m ON m.organization_id=w.organization_id AND m.message_id=w.message_id
), candidates AS (
  SELECT * FROM text_candidates UNION ALL SELECT * FROM activity_candidates
)
SELECT DISTINCT ON (r.organization_id,r.report_row_id,c.message_id)
  r.organization_id,r.report_row_id,r.report_source_id,r.asset_id,r.reported_date,
  c.message_id,c.message_date,c.match_basis,'review_required'::text AS reconciliation_status,
  false AS changes_canonical_state
FROM report_rows r JOIN candidates c ON c.organization_id=r.organization_id
 AND c.asset_id=r.asset_id AND c.reported_date=r.reported_date
ORDER BY r.organization_id,r.report_row_id,c.message_id,c.priority
$$;
REVOKE ALL ON FUNCTION public.motil_whatsapp_excel_report_links_v1(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.motil_whatsapp_excel_report_links_v1(uuid,uuid) TO service_role;
COMMENT ON FUNCTION public.motil_whatsapp_excel_report_links_v1(uuid,uuid) IS
'Scoped 30-day source links; identity and date candidates only, not confirmation of status, shift, availability or work performed.';
