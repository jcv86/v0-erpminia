import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import { utils, write } from 'xlsx';

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync('lib/production/extraction-statistics.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const exports = {};
runInNewContext(compiled, { exports, require, Buffer });
const { parseExtractionStatistics } = exports;

const filename = 'ESTADISTICAS DE PRODUCCION 28 DE OCTUBRE 2026.xlsx';
function workbook({ total = 300, date = 46323 } = {}) {
  const sheet = utils.aoa_to_sheet([
    [], [null, 'Estadística de extracción a planta octubre 2026'],
    [null, null, null, null, null, null, null, 'Fecha', date],
    [null, 'Mina Peumo'],
    [null, 'Preparaciones', null, null, 'TMS Extraídas', 'TMS teórico a extraer a la fecha', '%', 'TMS programado octubre 2026'],
    [null, 'Acceso', null, null, 100, 125, null, 150],
    [null, 'Total Mina Peumo', null, null, 100, 125, null, 150],
    [null, 'Mina Don Jaime'],
    [null, 'Producción cámaras'],
    [null, 'Cámara', null, null, 200, 225, null, 250],
    [null, 'Total Mina Don Jaime', null, null, 200, 225, null, 250],
    [null, 'Tonelaje total extraído al', null, date, total, 350, null, 400],
  ]);
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, 'OCTUBRE 2026');
  return write(book, { type: 'buffer', bookType: 'xlsx' });
}

test('extraction parser preserves real, cutoff and monthly values and rejects mismatched originals', () => {
  const result = parseExtractionStatistics(filename, workbook());
  assert.equal(result.cutoff, '2026-10-28');
  const withoutDe = parseExtractionStatistics('ESTADISTICAS DE PRODUCCION 28 OCTUBRE 2026.xlsx', workbook());
  assert.equal(withoutDe.cutoff, result.cutoff);
  assert.equal(withoutDe.sourceFile, filename);
  assert.deepEqual(withoutDe.summaries, result.summaries);
  assert.equal(result.records.find(row => row.record_type === 'extraction_plan_peumo').normalized_values.value, 125);
  assert.equal(result.records.find(row => row.record_type === 'extraction_month_plan_peumo').normalized_values.value, 150);
  assert.equal(result.records.find(row => row.record_type === 'extraction_plan_don_jaime').source_values.reported_cell, 'F11');
  assert.equal(result.records.filter(row => row.record_type === 'sector_monthly_actual_plan_source').length, 2);
  assert.throws(() => parseExtractionStatistics('Reporte_Diario_Mina.xlsx', workbook()), /XLSX original/);
  assert.throws(() => parseExtractionStatistics(filename, workbook({ date: 46322 })), /fecha interna/);
  assert.throws(() => parseExtractionStatistics(filename, workbook({ total: 301 })), /no concilia/);
});

test('extraction imports an original atomically and reconciles an identical legacy document', async () => {
  const db = new PGlite();
  const org = '00000000-0000-4000-8000-000000000001';
  const actor = '00000000-0000-4000-8000-000000000002';
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table production_source_documents(
        organization_id uuid, source_file text, source_file_sha256 text, source_kind text,
        period_start date, period_end date, canonical_role text, row_count integer, notes text,
        unique(organization_id,source_file_sha256)
      );
      create table production_source_sheet_registry(
        organization_id uuid, source_file text, source_file_sha256 text, source_sheet text,
        handling text, domain text, row_level_materialized bool
      );
      create table production_source_normalized_records(
        organization_id uuid, source_file text, source_file_sha256 text, source_sheet text,
        source_row integer, domain text, record_type text, period_start date, entity_label text,
        semantic_status text, source_values jsonb, normalized_values jsonb, updated_at timestamptz,
        unique(organization_id,source_file_sha256,source_sheet,source_row,record_type)
      );
    `);
    await db.exec(readFileSync('supabase/migrations/20261129211000_import_production_extraction_statistics.sql', 'utf8'));

    const parsed = parseExtractionStatistics(filename, workbook());
    const statement = 'select import_production_extraction_statistics($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) as result';
    const params = [org, actor, filename, parsed.sha256, parsed.cutoff, parsed.sheetName, filename, 'Correo de referencia', JSON.stringify(parsed.records)];
    const broken = [...parsed.records, parsed.records[0]];
    await assert.rejects(db.query(statement, [...params.slice(0, 8), JSON.stringify(broken)]), /duplicate key/);
    assert.equal((await db.query('select count(*)::int as count from production_source_documents')).rows[0].count, 0);
    assert.equal((await db.query('select count(*)::int as count from production_source_sheet_registry')).rows[0].count, 0);

    assert.deepEqual((await db.query(statement, params)).rows[0].result, { status: 'imported', recordCount: 8 });
    assert.deepEqual((await db.query(statement, params)).rows[0].result, { status: 'already_imported', recordCount: 8, correctedCount: 0 });
    const competing = [...params];
    competing[3] = 'b'.repeat(64);
    assert.equal((await db.query(statement, competing)).rows[0].result.status, 'conflict');
    await db.exec(`update production_source_normalized_records
      set normalized_values = jsonb_set(normalized_values, '{value}', '150')
      where record_type='extraction_plan_peumo'`);
    assert.deepEqual((await db.query(statement, params)).rows[0].result, { status: 'reconciled', recordCount: 8, correctedCount: 1 });
    const correction = await db.query(`select source_values,normalized_values from production_source_normalized_records
      where record_type='extraction_plan_peumo'`);
    assert.equal(correction.rows[0].normalized_values.value, 125);
    assert.equal(correction.rows[0].source_values.previous_reported_value, 150);
    assert.equal(correction.rows[0].source_values.correction_actor_id, actor);
    assert.deepEqual((await db.query(statement, params)).rows[0].result, { status: 'already_imported', recordCount: 8, correctedCount: 0 });
    const audit = await db.query('select notes::jsonb as audit from production_source_documents where source_file_sha256=$1', [parsed.sha256]);
    assert.equal(audit.rows[0].audit.actor_id, actor);
    assert.equal(audit.rows[0].audit.source_reference, 'Correo de referencia');
  } finally {
    await db.close();
  }
});
