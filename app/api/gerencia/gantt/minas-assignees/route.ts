export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';

const privateHeaders = { 'Cache-Control': 'private, no-store' };
const managerRoles = new Set(['superadmin', 'admin', 'manager']);

function normalize(value: unknown) {
  return String(value || '').trim().toLocaleUpperCase('es-CL')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function roleKey(value: string) {
  const cargo = normalize(value);
  if (cargo.includes('GEOLOG')) return 'geology';
  if (cargo === 'JEFE ING. PLA MINA' || cargo === 'JEFE ING PLA MINA') return 'planning_lead';
  if (cargo.includes('ASISTENTE') && cargo.includes('INGENIERIA') && cargo.includes('PLANIFICACION') && cargo.includes('MINA')) return 'planning_assistant';
  if (cargo === 'JEFE MINA DON JAIME') return 'mine_don_jaime';
  if (cargo === 'JEFE MINA PEUMO') return 'mine_peumo';
  if (cargo.includes('TALLER') && cargo.includes('DON JAIME')) return 'workshop_don_jaime';
  if (cargo.includes('TALLER') && cargo.includes('PEUMO')) return 'workshop_peumo';
  if (cargo.includes('TALLER') && cargo.includes('SAN PEDRO')) return 'workshop_san_pedro';
  if (cargo.includes('MECANICO') && cargo.includes('DON JAIME')) return 'mechanic_don_jaime';
  if (cargo.includes('MECANICO') && cargo.includes('PEUMO')) return 'mechanic_peumo';
  if (cargo === 'GERENTE DE OPERACIONES') return 'operations_manager';
  return null;
}

export async function GET(request: NextRequest) {
  const context = await getOrganizationContext(request);
  if (!context.ok) return context.response;
  if (!managerRoles.has(String(context.role || '').toLowerCase())) {
    return NextResponse.json({ error: 'Vista reservada a Gerencia y Administración.' }, { status: 403, headers: privateHeaders });
  }

  const { data, error } = await context.supabase.from('profiles')
    .select('full_name,cargos!profiles_cargo_id_fkey(name)')
    .eq('organization_id', context.organizationId)
    .eq('status', 'active')
    .limit(500);
  if (error || !data) {
    return NextResponse.json({ error: 'No se pudieron verificar los usuarios activos de Minas.' }, { status: 503, headers: privateHeaders });
  }

  const assignees = data.flatMap((profile: any) => {
    const cargoValue = profile.cargos;
    const cargo = Array.isArray(cargoValue) ? cargoValue[0] : cargoValue;
    const cargoName = String(cargo?.name || '').trim();
    const fullName = String(profile.full_name || '').trim();
    const assignmentRole = roleKey(cargoName);
    if (!fullName || !assignmentRole) return [];
    return [{ fullName, roleKey: assignmentRole }];
  }).sort((a: { roleKey: string; fullName: string }, b: { roleKey: string; fullName: string }) =>
    a.roleKey.localeCompare(b.roleKey, 'es-CL') || a.fullName.localeCompare(b.fullName, 'es-CL'));

  return NextResponse.json({ assignees }, { headers: privateHeaders });
}
