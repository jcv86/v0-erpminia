#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { basename } from 'node:path';
import pg from 'pg';
import { rowsFromWorkbook, buildMasterCrosswalk, prepareReportedRows } from '../lib/maintenance/reported-availability-import.mjs';
import { prepareReportedAvailabilityImport } from '../lib/maintenance/availability-ingest-lock.mjs';

const { Client } = pg;
const ORG_DEFAULT = '2bd7fe06-8e4f-4a3a-b261-e3f5d8aa3dee';

function parseArgs(argv) {
  const out = { commit: false, organizationId: ORG_DEFAULT, mine: 'Don Jaime' };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--file') out.file = argv[++i];
    else if (value === '--organization-id') out.organizationId = argv[++i];
    else if (value === '--mine') out.mine = argv[++i];
    else if (value === '--gmail-message-id') out.gmailMessageId = argv[++i];
    else if (value === '--received-at') out.receivedAt = argv[++i];
    else if (value === '--source-owner') out.sourceOwner = argv[++i];
    else if (value === '--commit') out.commit = true;
    else if (value === '--help' || value === '-h') out.help = true;
    else throw new Error(`Argumento desconocido: ${value}`);
  }
  return out;
}

function help() {
  console.log(`Uso:
  node scripts/import-don-jaime-reported-availability.mjs --file <reporte.xlsx> [--gmail-message-id <id>] [--received-at <iso>] [--commit]

Sin --commit: analiza, normaliza y reporta estados.
Con --commit: conserva la evidencia diaria en maintenance_reported_availability_*.
STANDBY queda review_required y no entra al denominador hasta validación operacional.
Requiere DATABASE_URL solamente con --commit.`);
}

async function crosswalk(client, organizationId, mine) {
  const planning = await client.query(
    `select r.asset_name_raw, r.canonical_asset_id, r.reconciliation_status, a.name as canonical_name, a.asset_code
       from public.planning_maintenance_source_rows r
       join public.planning_maintenance_source_imports i on i.id=r.import_id and i.organization_id=r.organization_id
       left join canonical.assets a on a.id=r.canonical_asset_id and a.organization_id=r.organization_id
      where r.organization_id=$1 and lower(coalesce(r.mine_raw,''))=lower($2)
        and i.status <> 'archived'`,
    [organizationId, mine],
  );

  return buildMasterCrosswalk(planning.rows);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return help();
  if (!args.file) throw new Error('Falta --file');

  const bytes = await readFile(args.file);
  const sourceSha = createHash('sha256').update(bytes).digest('hex');
  const parsed = rowsFromWorkbook(bytes, args.file);

  const stateCounts = parsed.rows.reduce((acc, row) => {
    acc[row.rawStatus] = (acc[row.rawStatus] || 0) + 1;
    return acc;
  }, {});

  const dryRun = {
    mode: args.commit ? 'commit' : 'dry-run',
    file: basename(args.file),
    mine: args.mine,
    reportedDate: parsed.reportedDate,
    sheet: parsed.sheetName,
    rows: parsed.rows.length,
    expectedBaseRows: parsed.expectedRows.length,
    stateCounts,
    includedAvailable: parsed.rows.filter((row) => row.classification === 'available').length,
    includedUnavailable: parsed.rows.filter((row) => row.classification === 'unavailable').length,
    reviewRequired: parsed.rows.filter((row) => row.classification === 'review_required').length,
  };

  if (!args.commit) {
    console.log(JSON.stringify(dryRun, null, 2));
    return;
  }
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL');

  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('begin');
    const preserved = await prepareReportedAvailabilityImport(client, args.organizationId, sourceSha, parsed.sheetName);
    if (preserved.rowCount > 0) {
      await client.query('commit');
      console.log(JSON.stringify({ ...dryRun, committed: false, preservedManualDecision: true,
        sourceId: preserved.rows[0].id, reviewRequired: 'El reporte ya contiene una identidad confirmada.' }, null, 2));
      return;
    }
    const maps = await crosswalk(client, args.organizationId, args.mine);
    const manifestResult = await client.query(
      `select id,gmail_message_id,email_sent_at,email_sender,filename,source_cutoff_date,source_profile
         from public.motil_email_source_manifest
        where organization_id=$1 and source_sha256=$2
        order by email_sent_at desc nulls last, created_at desc
        limit 1`,
      [args.organizationId, sourceSha],
    );
    const manifest = manifestResult.rows[0] || null;
    const manifestCutoff = manifest?.source_cutoff_date ? String(manifest.source_cutoff_date).slice(0, 10) : null;
    const manifestDateConflict = Boolean(manifestCutoff && manifestCutoff !== parsed.reportedDate);
    const sourceStatus = manifestDateConflict ? 'review_required' : 'official_source';
    const sourceIsCurrent = !manifestDateConflict;

    if (sourceIsCurrent) {
      await client.query(
        `update public.maintenance_reported_availability_sources
            set is_current=false, status='archived'
          where organization_id=$1 and lower(mine)=lower($2) and reported_date=$3 and is_current=true`,
        [args.organizationId, args.mine, parsed.reportedDate],
      );
    }

    const source = await client.query(
      `insert into public.maintenance_reported_availability_sources
        (organization_id,mine,reported_date,source_manifest_id,source_file,source_sha256,source_sheet,gmail_message_id,received_at,source_owner,status,is_current)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (organization_id,source_sha256,source_sheet)
       do update set source_manifest_id=coalesce(excluded.source_manifest_id,maintenance_reported_availability_sources.source_manifest_id),
                     gmail_message_id=coalesce(excluded.gmail_message_id,maintenance_reported_availability_sources.gmail_message_id),
                     received_at=coalesce(excluded.received_at,maintenance_reported_availability_sources.received_at),
                     source_owner=coalesce(excluded.source_owner,maintenance_reported_availability_sources.source_owner),
                     is_current=excluded.is_current,status=excluded.status
       returning id`,
      [
        args.organizationId,
        args.mine,
        parsed.reportedDate,
        manifest?.id || null,
        basename(args.file),
        sourceSha,
        parsed.sheetName,
        args.gmailMessageId || manifest?.gmail_message_id || null,
        args.receivedAt || manifest?.email_sent_at || null,
        args.sourceOwner || manifest?.email_sender || null,
        sourceStatus,
        sourceIsCurrent,
      ],
    );
    const sourceId = source.rows[0].id;

    const prepared = prepareReportedRows(parsed, maps, sourceSha);
    let matched = 0;
    let unresolved = 0;
    let duplicateRows = 0;
    let expectedMissing = 0;
    for (const { row, resolution, classification, rowHash, reviewReason } of prepared) {
      if (row.evidenceRole === 'expected_missing') expectedMissing += 1;
      if (resolution.status === 'matched') matched += 1;
      else unresolved += 1;
      if (reviewReason?.startsWith('Activo repetido')) duplicateRows += 1;
      await client.query(
        `insert into public.maintenance_reported_availability_rows
          (organization_id,source_id,source_sheet,source_row,evidence_role,raw_asset_name,canonical_asset_id,raw_status,normalized_state,availability_classification,downtime_kind,meter_unit,meter_value,detail,work_performed,part_required,responsible,planning_observation,cost_center_raw,source_payload,row_hash,reconciliation_status,reconciliation_method,review_reason,validation_status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,$21,$22,$23,$24,'valid')
         on conflict (source_id,source_sheet,source_row)
         do update set evidence_role=excluded.evidence_role,
                       canonical_asset_id=excluded.canonical_asset_id,
                       raw_status=excluded.raw_status,
                       normalized_state=excluded.normalized_state,
                       availability_classification=excluded.availability_classification,
                       downtime_kind=excluded.downtime_kind,
                       meter_value=excluded.meter_value,
                       detail=excluded.detail,
                       planning_observation=excluded.planning_observation,
                       cost_center_raw=excluded.cost_center_raw,
                       source_payload=excluded.source_payload,
                       reconciliation_status=excluded.reconciliation_status,
                       reconciliation_method=excluded.reconciliation_method,
                       review_reason=excluded.review_reason,
                       updated_at=now()`,
        [
          args.organizationId,
          sourceId,
          row.sourceSheet,
          row.sourceRow,
          row.evidenceRole,
          row.rawAssetName,
          resolution.canonicalAssetId,
          row.rawStatus,
          row.normalizedState,
          classification,
          row.downtimeKind,
          row.meterUnit,
          row.meterValue,
          row.detail,
          row.workPerformed,
          row.partRequired,
          row.responsible,
          row.planningObservation,
          row.costCenterRaw,
          JSON.stringify(row),
          rowHash,
          resolution.status,
          resolution.method,
          reviewReason,
        ],
      );
    }
    await client.query('commit');
    console.log(JSON.stringify({
      ...dryRun,
      committed: true,
      matched,
      unresolved,
      duplicateRows,
      expectedMissing,
      sourceManifestId: manifest?.id || null,
      manifestDateConflict,
      sourceStatus,
      sourceIsCurrent,
    }, null, 2));
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
