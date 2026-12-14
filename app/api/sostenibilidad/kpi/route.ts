export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getSustainabilityContext } from '@/lib/api/sostenibilidad-mvp';
import { requireModuleAccess, MODULE_KEYS } from '@/lib/api/module-access';

export async function GET(request: NextRequest) {
  const context = await getSustainabilityContext(request);
  if (!context.ok) return context.response;

  const access = await requireModuleAccess(request, MODULE_KEYS.HSE_KPLS, false);
  if (!access.authorized) return access.response;

  try {
    const [{ data, error }, { data: corrections, error: correctionsError }] = await Promise.all([
      context.supabase
        .from('sostenibilidad_kpis')
        .select('*')
        .eq('organization_id', context.organizationId)
        .order('mes_ano', { ascending: false }),
      context.supabase
        .from('sostenibilidad_kpi_corrections')
        .select('id,kpi_id,corrected_by,reason,previous_values,corrected_values,created_at')
        .eq('organization_id', context.organizationId)
        .order('created_at', { ascending: false }),
    ]);

    if (error) throw error;
    if (correctionsError) throw correctionsError;

    return NextResponse.json({ data: data || [], corrections: corrections || [], canWrite: access.canWrite });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron cargar los KPIs';
    console.error('[sostenibilidad][kpi] GET fallback:', message);
    return NextResponse.json({ error: 'No se pudieron cargar los KPIs.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const context = await getSustainabilityContext(request);
  if (!context.ok) return context.response;

  const access = await requireModuleAccess(request, MODULE_KEYS.HSE_KPLS, true);
  if (!access.authorized) return access.response;

  try {
    const body = await request.json();
    const mesAno = String(body.mes_ano ?? '').trim();
    const periodDate = new Date(`${mesAno}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(mesAno) ||
      Number.isNaN(periodDate.getTime()) ||
      periodDate.toISOString().slice(0, 10) !== mesAno
    ) {
      return NextResponse.json({ error: 'Indica una fecha válida para el período del KPI.' }, { status: 400 });
    }

    const fields = [
      'tasa_accidentabilidad',
      'tasa_frecuencia',
      'tasa_gravedad',
      'dias_sin_accidentes',
    ] as const;
    const values = Object.fromEntries(fields.map((field) => [field, body[field]])) as Record<(typeof fields)[number], unknown>;
    for (const field of fields) {
      const value = values[field];
      if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value)) || Number(value) < 0 || (field === 'dias_sin_accidentes' && !Number.isInteger(Number(value)))) {
        return NextResponse.json({ error: `El campo ${field} debe ser un número válido igual o mayor que cero.` }, { status: 400 });
      }
    }

    const { data: existing, error: lookupError } = await context.supabase
      .from('sostenibilidad_kpis')
      .select('id')
      .eq('organization_id', context.organizationId)
      .eq('mes_ano', mesAno)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) {
      return NextResponse.json(
        { error: 'Ya existe un KPI para este período. El registro mensual no se sobrescribe; solicita una corrección con trazabilidad.' },
        { status: 409 }
      );
    }

    const { data, error } = await context.supabase
      .from('sostenibilidad_kpis')
      .insert(
        {
          organization_id: context.organizationId,
          mes_ano: mesAno,
          tasa_accidentabilidad: Number(values.tasa_accidentabilidad),
          tasa_frecuencia: Number(values.tasa_frecuencia),
          tasa_gravedad: Number(values.tasa_gravedad),
          dias_sin_accidentes: Number(values.dias_sin_accidentes),
          created_by: context.userId,
          updated_at: new Date().toISOString(),
        }
      )
      .select('*')
      .single();

    if (error?.code === '23505') {
      return NextResponse.json({ error: 'Ya existe un KPI para este período.' }, { status: 409 });
    }
    if (error) throw error;

    return NextResponse.json({ data }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo guardar el KPI';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const context = await getSustainabilityContext(request);
  if (!context.ok) return context.response;

  const access = await requireModuleAccess(request, MODULE_KEYS.HSE_KPLS, true);
  if (!access.authorized) return access.response;

  try {
    const body = await request.json();
    const id = String(body.id ?? '').trim();
    const reason = String(body.reason ?? '').trim();
    if (!id) return NextResponse.json({ error: 'Indica el KPI que deseas corregir.' }, { status: 400 });
    if (reason.length < 10) return NextResponse.json({ error: 'Explica el motivo de la corrección (mínimo 10 caracteres).' }, { status: 400 });

    const fields = ['tasa_accidentabilidad', 'tasa_frecuencia', 'tasa_gravedad', 'dias_sin_accidentes'] as const;
    const values: Record<string, number> = {};
    for (const field of fields) {
      const value = body[field];
      if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value)) || Number(value) < 0 || (field === 'dias_sin_accidentes' && !Number.isInteger(Number(value)))) {
        return NextResponse.json({ error: `El campo ${field} debe ser un número válido${field === 'dias_sin_accidentes' ? ' entero' : ''} igual o mayor que cero.` }, { status: 400 });
      }
      values[field] = Number(value);
    }

    const { data, error } = await context.supabase.rpc('correct_sostenibilidad_kpi', {
      p_organization_id: context.organizationId,
      p_kpi_id: id,
      p_corrected_by: context.userId,
      p_reason: reason,
      p_values: values,
    });
    if (error) {
      if (error.code === 'P0002') return NextResponse.json({ error: 'No se encontró el KPI dentro de esta organización.' }, { status: 404 });
      throw error;
    }

    return NextResponse.json({ data });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo corregir el KPI';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

