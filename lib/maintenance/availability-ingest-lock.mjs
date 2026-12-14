// The caller must already be inside the transaction that writes the source/rows.
export async function prepareReportedAvailabilityImport(client, organizationId, sourceSha, sheetName) {
  await client.query("select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('motil:reported-availability:' || $1::uuid::text, 0))", [organizationId]);
  return client.query(
    `select s.id from public.maintenance_reported_availability_sources s
       where s.organization_id=$1 and s.source_sha256=$2 and s.source_sheet=$3
         and exists (select 1 from public.maintenance_reported_availability_rows r
           where r.source_id=s.id and r.organization_id=s.organization_id
             and r.reconciliation_method='manual_identity_v1')`,
    [organizationId, sourceSha, sheetName],
  );
}
