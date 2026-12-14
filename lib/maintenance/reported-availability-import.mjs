import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';

// Shared parser and deterministic identity resolution for the manual importer
// and the automated Gmail intake. No database or operational-state writes.
export function text(value) {
  if (value === null || value === undefined) return null;
  const out = String(value).trim();
  return out || null;
}

function number(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const out = Number(value);
  return Number.isFinite(out) ? out : null;
}

export function normalized(value) {
  return (text(value) || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/N[°º]/g, 'N')
    .replace(/ONRAM/g, 'OMRAM')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sha(...parts) {
  return createHash('sha256').update(parts.map((part) => part ?? '').join('|')).digest('hex');
}

function parseDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const raw = text(value);
  if (!raw) return null;
  const cl = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T]00:00:00(?:\.000)?Z?)?$/);
  const day = cl ? cl[3]+'-'+cl[2].padStart(2,'0')+'-'+cl[1].padStart(2,'0')
    : iso ? iso[1]+'-'+iso[2]+'-'+iso[3] : null;
  if(!day)return null;
  const parsed=new Date(day+'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10)===day ? day : null;
}

function normalizeState(rawStatus) {
  const status = normalized(rawStatus);
  if (status === 'OPERATIVO' || status.startsWith('OPERATIVO OBS')) {
    return { normalizedState: 'available', classification: 'available', downtimeKind: null };
  }
  if (status === 'EN MANTENCION' || status === 'FUERA DE SERVICIO') {
    return { normalizedState: 'unavailable', classification: 'unavailable', downtimeKind: 'unknown' };
  }
  if (status === 'STANDBY') {
    return { normalizedState: 'standby', classification: 'review_required', downtimeKind: null };
  }
  return { normalizedState: 'unknown', classification: 'review_required', downtimeKind: null };
}

function readWorkbook(bytes, bounded = true) {
  const workbook = XLSX.read(bytes, { type: 'buffer', cellDates: true, cellFormula: true, ...(bounded ? { sheetRows: 600 } : {}) });
  if (!bounded) return workbook;
  if (workbook.SheetNames.length > 24) throw new Error('daily_workbook_sheet_limit');
  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    const ref = sheet['!fullref'] || sheet['!ref'];
    if (ref) {
      const range = XLSX.utils.decode_range(ref);
      if (range.e.r >= 600 || range.e.c >= 80) throw new Error('daily_workbook_range_limit');
    }
  }
  return workbook;
}
function sheetMatrix(sheet) {
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
  range.s.r = 0;
  range.s.c = 0;
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true, range: XLSX.utils.encode_range(range) });
}
export function rowsFromWorkbook(bytes, filename, inspectedWorkbook, selectedSheet) {
  const workbook = inspectedWorkbook || readWorkbook(bytes, false);
  const sheetName = selectedSheet || (workbook.SheetNames.includes('Reporte Diario') ? 'Reporte Diario' : workbook.SheetNames[0]);
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error('El workbook no contiene una hoja utilizable.');

  const matrix = sheetMatrix(sheet);
  let reportedDate = null;
  let headerIndex = -1;
  let headers = [];

  for (let index = 0; index < Math.min(matrix.length, 20); index += 1) {
    const row = matrix[index] || [];
    for (let cell = 0; cell < row.length; cell += 1) {
      if (normalized(row[cell]) === 'FECHA DEL REPORTE') {
        for (let next = cell + 1; next < Math.min(row.length, cell + 8); next += 1) {
          const candidate = parseDate(row[next]);
          if (candidate) {
            reportedDate = candidate;
            break;
          }
        }
      }
    }
    const labels = row.map(normalized);
    if (labels.includes('EQUIPO') && labels.includes('ESTADO')) {
      headerIndex = index;
      headers = labels;
      break;
    }
  }

  if (!reportedDate) throw new Error(`No se pudo resolver Fecha del reporte en ${filename}`);
  if (headerIndex < 0) throw new Error(`No se encontró la fila Equipo/Estado en ${filename}`);

  const indexOf = (label) => headers.indexOf(normalized(label));
  const output = [];
  for (let index = headerIndex + 1; index < matrix.length; index += 1) {
    const row = matrix[index] || [];
    const rawAssetName = text(row[indexOf('Equipo')]);
    const rawStatus = text(row[indexOf('Estado')]) || 'SIN INFORMACIÓN';
    if (!rawAssetName) continue;
    if (normalized(rawAssetName).startsWith('RESUMEN DEL DIA') || normalized(rawAssetName).startsWith('ALERTAS DEL REPORTE')) break;
    const state = normalizeState(rawStatus);
    output.push({
      sourceSheet: sheetName,
      sourceRow: index + 1,
      evidenceRole: 'reported',
      rawAssetName,
      rawStatus,
      ...state,
      meterUnit: indexOf('Unidad') >= 0 ? text(row[indexOf('Unidad')]) : null,
      meterValue: indexOf('Horómetro / Km actual') >= 0 ? number(row[indexOf('Horómetro / Km actual')]) : null,
      detail: indexOf('Detalle / Diagnóstico') >= 0 ? text(row[indexOf('Detalle / Diagnóstico')]) : null,
      workPerformed: indexOf('Trabajo realizado') >= 0 ? text(row[indexOf('Trabajo realizado')]) : null,
      partRequired: indexOf('Repuesto requerido') >= 0 ? text(row[indexOf('Repuesto requerido')]) : null,
      responsible: indexOf('Responsable') >= 0 ? text(row[indexOf('Responsable')]) : null,
      planningObservation: indexOf('Observación planificación') >= 0 ? text(row[indexOf('Observación planificación')]) : null,
      costCenterRaw: indexOf('CC') >= 0 ? text(row[indexOf('CC')]) : null,
      // Original XLSX remains immutable. Preserve source cell errors and formulas
      // independently of normalized numeric values (never coerce errors to zero).
      sourceCells: Object.fromEntries(row.flatMap((_, column) => {
        const address = XLSX.utils.encode_cell({ r: index, c: column });
        const cell = sheet[address];
        return cell && (cell.f || cell.t === 'e') ? [[address, {
          formula: cell.f || null, error: cell.t === 'e' ? String(cell.w ?? cell.v) : null,
          cachedValue: cell.t === 'e' ? null : cell.v ?? null,
        }]] : [];
      })),
    });
  }

  const baseSheetName = workbook.SheetNames.includes('Base Equipos') ? 'Base Equipos' : null;
  const expectedRows = [];
  if (baseSheetName) {
    const baseSheet = workbook.Sheets[baseSheetName];
    const baseMatrix = sheetMatrix(baseSheet);
    let baseHeaderIndex = -1;
    let baseHeaders = [];
    for (let index = 0; index < Math.min(baseMatrix.length, 10); index += 1) {
      const labels = (baseMatrix[index] || []).map(normalized);
      if (labels.includes('EQUIPO')) {
        baseHeaderIndex = index;
        baseHeaders = labels;
        break;
      }
    }
    if (baseHeaderIndex >= 0) {
      const baseIndexOf = (label) => baseHeaders.indexOf(normalized(label));
      for (let index = baseHeaderIndex + 1; index < baseMatrix.length; index += 1) {
        const row = baseMatrix[index] || [];
        const rawAssetName = text(row[baseIndexOf('Equipo')]);
        if (!rawAssetName) continue;
        expectedRows.push({
          sourceSheet: baseSheetName,
          sourceRow: index + 1,
          evidenceRole: 'expected_missing',
          rawAssetName,
          rawStatus: 'SIN INFORMACIÓN',
          normalizedState: 'unknown',
          classification: 'review_required',
          downtimeKind: null,
          meterUnit: baseIndexOf('Unidad') >= 0 ? text(row[baseIndexOf('Unidad')]) : null,
          meterValue: null,
          detail: null,
          workPerformed: null,
          partRequired: null,
          responsible: null,
          planningObservation: baseIndexOf('Observación') >= 0 ? text(row[baseIndexOf('Observación')]) : null,
          costCenterRaw: null,
        });
      }
    }
  }

  return { sheetName, baseSheetName, reportedDate, rows: output, expectedRows };
}
export function plate(value) {
  const match = normalized(value).match(/\b([A-Z]{4})\s?(\d{2})\b/);
  return match ? `${match[1]}-${match[2]}` : null;
}


const MINE_NAMES = new Map([
  ['DON JAIME','Don Jaime'], ['PEUMO','Peumo'],
  ['RAIZ DEL COBRE','Raíz del Cobre'], ['SAN PEDRO','San Pedro'],
]);
export function inspectDailyWorkbook(bytes, filename) {
  const workbook=readWorkbook(bytes);
  const candidates=[];
  let recognized=false;
  for (const sheetName of workbook.SheetNames) {
    const matrix=sheetMatrix(workbook.Sheets[sheetName]);
    for (const row of matrix.slice(0,10)) for (const cell of row) {
      const title=normalized(cell);
      if (!title.startsWith('REPORTE DIARIO DE EQUIPOS')) continue;
      recognized=true;
      const mine=MINE_NAMES.get(title.replace(/^REPORTE DIARIO DE EQUIPOS(?: MINA)? /,''));
      if(mine) candidates.push({sheetName,mine});
    }
  }
  if (!recognized) return null;
  const unique=[...new Map(candidates.map(c=>[c.sheetName+'|'+c.mine,c])).values()];
  if(unique.length!==1) throw new Error('daily_report_mine_or_sheet_conflict');
  const {sheetName,mine}=unique[0];
  const parsed=rowsFromWorkbook(bytes,filename,workbook,sheetName);
  if(!parsed.rows.length)throw new Error('daily_report_no_observations');
  return {...parsed,mine};
}
export function buildMasterCrosswalk(planningRows) {
  const exact = new Map();
  const plateCandidates = new Map();
  const add=(map,key,id)=>{
    if(!key)return;
    const ids=map.get(key) || new Set();
    ids.add(id);
    map.set(key,ids);
  };
  for(const row of planningRows){
    if(row.reconciliation_status!=='matched' || !row.canonical_asset_id)continue;
    for(const candidate of [row.asset_name_raw,row.canonical_name,row.asset_code]){
      add(exact,normalized(candidate),row.canonical_asset_id);
      add(plateCandidates,plate(candidate),row.canonical_asset_id);
    }
  }
  return {exact,plateCandidates};
}
export function resolveAsset(row,maps){
  const ids=new Set();
  const plateIds=new Set();
  for(const candidate of [row.rawAssetName,row.costCenterRaw]){
    for(const id of maps.exact.get(normalized(candidate)) || [])ids.add(id);
    for(const id of maps.plateCandidates.get(plate(candidate)) || [])plateIds.add(id);
  }
  const combined=new Set([...ids,...plateIds]);
  if(combined.size>1)return {canonicalAssetId:null,status:'ambiguous',method:'official_master_identity_conflict',reviewReason:'Identidad con más de un candidato en Programa Maestro.'};
  if(combined.size===1)return {canonicalAssetId:[...combined][0],status:'matched',method:ids.size?'official_master_exact':'official_master_unique_plate'};
  return {canonicalAssetId:null,status:'review_required',method:null,reviewReason:'Sin match determinístico en Programa Maestro oficial.'};
}
export function prepareReportedRows(parsed,maps,sourceSha){
  const reportedResolvedRows=parsed.rows.map(row=>({row,resolution:resolveAsset(row,maps)}));
  const reportedCanonicalIds=new Set(reportedResolvedRows.filter(i=>i.resolution.status==='matched').map(i=>i.resolution.canonicalAssetId));
  const reportedRawKeys=new Set(parsed.rows.map(row=>normalized(row.rawAssetName)));
  const expectedMissingResolvedRows=parsed.expectedRows.map(row=>({row,resolution:resolveAsset(row,maps)}))
    .filter(i=>!(i.resolution.canonicalAssetId && reportedCanonicalIds.has(i.resolution.canonicalAssetId)) && !reportedRawKeys.has(normalized(i.row.rawAssetName)));
  const matchedAssetCounts=new Map(),rawNameCounts=new Map();
  for(const {row,resolution} of reportedResolvedRows){
    const key=normalized(row.rawAssetName);
    rawNameCounts.set(key,(rawNameCounts.get(key)||0)+1);
    if(resolution.status==='matched' && resolution.canonicalAssetId)
      matchedAssetCounts.set(resolution.canonicalAssetId,(matchedAssetCounts.get(resolution.canonicalAssetId)||0)+1);
  }
  const duplicateCanonicalIds=new Set([...matchedAssetCounts].filter(([,count])=>count>1).map(([id])=>id));
  const duplicateRawKeys=new Set([...rawNameCounts].filter(([,count])=>count>1).map(([key])=>key));
  return [...reportedResolvedRows,...expectedMissingResolvedRows].map(({row,resolution:original})=>{
    let resolution=original;
    let classification=row.classification;
    if(row.evidenceRole==='expected_missing')classification = 'review_required';
    if (resolution.status !== 'matched') classification = 'review_required';
    if((resolution.canonicalAssetId && duplicateCanonicalIds.has(resolution.canonicalAssetId)) ||
      (row.evidenceRole==='reported' && duplicateRawKeys.has(normalized(row.rawAssetName)))){
      classification = 'review_required';
      resolution={...resolution,canonicalAssetId:null,status:'ambiguous',reviewReason:'Activo repetido dentro del mismo reporte diario; excluido del denominador hasta revisión.'};
    }
    return {row,resolution,classification,rowHash:sha(sourceSha,row.sourceSheet,row.sourceRow,row.rawAssetName,row.rawStatus,row.meterValue),
      reviewReason:resolution.reviewReason || (row.evidenceRole==='expected_missing'?'Equipo esperado en Base Equipos sin estado diario reportado.':null)};
  });
}
