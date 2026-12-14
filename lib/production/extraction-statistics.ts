import { createHash } from 'node:crypto';
import XLSX from 'xlsx';

const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const mines = [
  { name: 'Peumo', key: 'peumo', totalLabel: 'TOTAL MINA PEUMO' },
  { name: 'Don Jaime', key: 'don_jaime', totalLabel: 'TOTAL MINA DON JAIME' },
] as const;

export const extractionFileLimit = 4 * 1024 * 1024;
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();
const nonnegative = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const isoDate = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

type SourceRecord = {
  source_row: number;
  record_type: string;
  entity_label: string;
  source_values: Record<string, unknown>;
  normalized_values: Record<string, unknown>;
};

export function parseExtractionStatistics(file: string, bytes: Buffer) {
  const match = /^ESTADISTICAS DE PRODUCCION (\d{1,2})(?: DE)? ([A-Z]+) (\d{4})\.XLSX$/.exec(normalize(file));
  if (!match || !bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new Error('Selecciona el XLSX original de Estadísticas de Producción de La Patagua.');
  }
  const [, day, month, year] = match;
  const monthNumber = months.indexOf(month) + 1;
  const cutoff = isoDate(Number(year), monthNumber, Number(day));
  const sheetLabel = `${month} ${year}`;
  const sheetNames: string[] = XLSX.read(bytes, { type: 'buffer', bookSheets: true }).SheetNames;
  const matchingSheets = sheetNames.filter(name => normalize(name) === sheetLabel);
  if (matchingSheets.length !== 1) throw new Error('El libro debe contener una sola hoja correspondiente al mes del archivo.');
  const [sheetName] = matchingSheets;
  const workbook = XLSX.read(bytes, { type: 'buffer', sheets: [sheetName], sheetRows: 300 });
  const sheet = workbook.Sheets[sheetName];
  const cell = (address: string): unknown => sheet[address]?.t === 'e' ? null : sheet[address]?.v;
  const label = (address: string) => typeof cell(address) === 'string' ? normalize(cell(address) as string) : '';
  const readDate = (address: string) => {
    const value = cell(address);
    const parsed = typeof value === 'number' ? XLSX.SSF.parse_date_code(value, { date1904: workbook.Workbook?.WBProps?.date1904 }) : null;
    return parsed ? isoDate(parsed.y, parsed.m, parsed.d) : null;
  };
  if (!monthNumber || readDate('I3') !== cutoff || !label('B2').startsWith(`ESTADISTICA DE EXTRACCION A PLANTA ${sheetLabel}`)) {
    throw new Error('La fecha interna o el encabezado de extracción no coincide con el nombre del archivo.');
  }
  const rowNumbers = Array.from({ length: 300 }, (_, index) => index + 1);
  const findRow = (predicate: (name: string) => boolean) => {
    const rows = rowNumbers.filter(row => predicate(label(`B${row}`)));
    if (rows.length !== 1) throw new Error('El corte no tiene una fila única para cada total de extracción requerido.');
    return rows[0];
  };
  const header = rowNumbers.find(row => label(`E${row}`) === 'TMS EXTRAIDAS'
    && label(`F${row}`).startsWith('TMS TEORICO A EXT') && label(`H${row}`).startsWith('TMS PROGRAMADO'));
  if (!header) throw new Error('Faltan las columnas de extracción real, teórico al corte y programa mensual.');

  const records: SourceRecord[] = [];
  function addMetric(row: number, column: string, type: string, name: string, role: string, required = true) {
    const address = `${column}${row}`;
    const value = nonnegative(cell(address));
    if (value === null) {
      if (required) throw new Error(`La celda ${address} debe contener un valor numérico no negativo.`);
      return null;
    }
    records.push({ source_row: row, record_type: type, entity_label: name,
      source_values: { cutoff, unit: 't', semantic_role: role, reported_value: value, reported_cell: address },
      normalized_values: { cutoff, unit: 't', role, value },
    });
    return value;
  }

  const summaries = mines.map(mine => {
    const end = findRow(name => name === mine.totalLabel);
    const start = findRow(name => name === `MINA ${normalize(mine.name)}`);
    if (start >= end) throw new Error(`El bloque de ${mine.name} no tiene un orden válido.`);
    const actual = addMetric(end, 'E', `extraction_actual_${mine.key}`, mine.name, 'actual')!;
    const expected = addMetric(end, 'F', `extraction_plan_${mine.key}`, mine.name, 'plan')!;
    const monthly = addMetric(end, 'H', `extraction_month_plan_${mine.key}`, mine.name, 'month_plan')!;
    let section: string | null = null;
    for (let row = start + 1; row < end; row++) {
      const name = label(`B${row}`);
      if (name.startsWith('PREPARACIONES')) section = 'Preparaciones';
      if (name.startsWith('PRODUCCION CAMARAS')) section = 'Camaras';
      if (!section || !name || /^(PREPARACIONES|PRODUCCION CAMARAS|SUB ?TOTAL|TOTAL)\b/.test(name)) continue;
      const actualTons = nonnegative(cell(`E${row}`));
      const expectedTons = nonnegative(cell(`F${row}`));
      const monthlyTons = nonnegative(cell(`H${row}`));
      if ([actualTons, expectedTons, monthlyTons].every(value => value === null)) continue;
      const forecastTons = nonnegative(cell(`I${row}`));
      records.push({ source_row: row, record_type: 'sector_monthly_actual_plan_source', entity_label: String(cell(`B${row}`)).trim(),
        source_values: { cutoff, source_actual_cell: `E${row}`, source_plan_to_cutoff_cell: `F${row}`,
          source_month_plan_cell: `H${row}`, source_forecast_cell: `I${row}`, source_label_cell: `B${row}`,
          reported_compliance_cache: sheet[`G${row}`]?.w ?? null, source_compliance_cell: `G${row}`,
          raw_actual_t: actualTons, raw_plan_to_cutoff_t: expectedTons, raw_month_plan_t: monthlyTons, raw_forecast_t: forecastTons },
        normalized_values: { mine: mine.name, role: 'source_sector_breakdown', unit: 't', cutoff, section,
          actual_was_blank: actualTons === null, actual_to_cutoff_t: actualTons, plan_to_cutoff_t: expectedTons,
          monthly_plan_t: monthlyTons, forecast_month_t: forecastTons, canonical_operational_posted: false },
      });
    }
    return { mine: mine.name, actual, expected, monthly };
  });

  const totalRow = findRow(name => name.startsWith('TONELAJE TOTAL EXTRAIDO AL'));
  if (readDate(`D${totalRow}`) !== cutoff) throw new Error('El total general indica una fecha distinta al corte.');
  for (const [column, metric] of [['E', 'actual'], ['F', 'expected'], ['H', 'monthly']] as const) {
    const total = nonnegative(cell(`${column}${totalRow}`));
    if (total === null || Math.abs(total - summaries.reduce((sum, mine) => sum + mine[metric], 0)) > 0.005) {
      throw new Error(`El total general de la columna ${column} no concilia con las dos minas.`);
    }
  }
  const forecastRow = rowNumbers.find(row => label(`B${row}`).includes('PROYECCION MENSUAL DE MINERAL'));
  const fineRow = rowNumbers.find(row => label(`B${row}`).startsWith('FINO EXTRAIDO A LA FECHA'));
  if (forecastRow) addMetric(forecastRow, 'E', 'forecast_end_month_reported', 'Proyección cierre de mes', 'projection', false);
  if (fineRow) addMetric(fineRow, 'E', 'fine_extracted_reported', 'Fino extraído', 'derived', false);

  return { cutoff, sourceFile: `ESTADISTICAS DE PRODUCCION ${Number(day)} DE ${month} ${year}.xlsx`, sheetName,
    sha256: createHash('sha256').update(bytes).digest('hex'), summaries, records };
}
