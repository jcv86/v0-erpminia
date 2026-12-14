export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getOrganizationContext } from '@/lib/api/organization-context';
import {MODULE_KEYS,requireModuleAccess,getModuleAccessLevel} from '@/lib/api/module-access';
import {loadRecoveryDependencies} from '@/lib/maintenance/load-recovery-cycle';
import {loadVerifiedRecoveryLinks} from '@/lib/maintenance/load-recovery-link-receipts';
import {displayRecoveryLinkNote,isReservedRecoveryNote} from '@/lib/maintenance/recovery-link.mjs';
import {recoveryDueState} from '@/lib/maintenance/recovery-commitments.mjs';
import type {RecoveryCommitmentRow} from '@/lib/maintenance/recovery-commitments.mjs';

type CommitmentStatus = 'open' | 'in_progress' | 'blocked' | 'done';
const allowedStatuses = new Set<CommitmentStatus>(['open', 'in_progress', 'blocked', 'done']);
const recoveryModule=(domain:string)=>domain==='warehouse'?MODULE_KEYS.BODEGA_INVENTARIO:domain==='coordination'?MODULE_KEYS.FIN_COMPRAS:domain==='maintenance'?MODULE_KEYS.MANT_OPERACIONES:null;
const noStore={'Cache-Control':'private, no-store'};
async function activeRecoveryActor(ctx:Extract<Awaited<ReturnType<typeof getOrganizationContext>>,{ok:true}>){
  const [profile,person]=await Promise.all([
    ctx.supabase.from('profiles').select('id').eq('organization_id',ctx.organizationId).eq('id',ctx.userId).eq('status','active').maybeSingle(),
    ctx.supabase.from('people').select('id').eq('organization_id',ctx.organizationId).eq('profile_id',ctx.userId).eq('employment_status','active').maybeSingle(),
  ]);
  return !profile.error&&!person.error&&Boolean(profile.data&&person.data);
}

export async function GET(request: NextRequest) {
  const ctx = await getOrganizationContext(request);
  if (!ctx.ok) return ctx.response;

  const area=request.nextUrl.searchParams.get('recoveryArea');
  if(area!==null){
    if(area!=='Bodega'&&area!=='Compras')return NextResponse.json({error:'Área inválida'},{status:400,headers:noStore});
    const domain=area==='Bodega'?'warehouse':'coordination';
    const access=await requireModuleAccess(request,area==='Bodega'?MODULE_KEYS.BODEGA_INVENTARIO:MODULE_KEYS.FIN_COMPRAS);
    if(!access.authorized)return access.response;
    if(access.organizationId!==ctx.organizationId||access.user.id!==ctx.userId)return NextResponse.json({error:'No autorizado'},{status:403,headers:noStore});
    try{
      const result=await ctx.supabase.from('motil_operational_commitments')
        .select('id,assignee_profile_id,title,detail,domain,priority,status,due_date,source_reference,resolution_note,created_by_profile_id,recovery_revision,recovery_source_row_id,recovery_asset_id,recovery_work_order_id,recovery_restriction,recovery_area,recovery_return_on,recovery_return_row_id,recovery_confirmed_at',{count:'exact'})
        .eq('organization_id',ctx.organizationId).eq('assignee_profile_id',ctx.userId).eq('domain',domain).eq('recovery_area',area).not('recovery_asset_id','is',null)
        .neq('status','done').order('due_date').limit(100).abortSignal(AbortSignal.timeout(3000)).overrideTypes<Array<RecoveryCommitmentRow&{domain:string;priority:string;source_reference:string}>,{merge:false}>();
      if(result.error||result.count!==result.data?.length)return NextResponse.json({error:'No se pudo verificar la cobertura de compromisos'},{status:503,headers:noStore});
      const verified=await loadVerifiedRecoveryLinks(ctx,result.data??[]);
      if(!verified)return NextResponse.json({error:'No se pudieron verificar las vinculaciones de recuperación'},{status:503,headers:noStore});
      const rows=(result.data??[]).filter(row=>verified.has(row.id));
      const [dependencies,canUpdate]=await Promise.all([loadRecoveryDependencies(ctx,rows),access.canWrite?activeRecoveryActor(ctx):Promise.resolve(false)]);
      const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      return NextResponse.json({items:rows.map(row=>({...row,resolution_note:displayRecoveryLinkNote(row.resolution_note),assignee_name:ctx.userName||'Responsable asignado',can_update:canUpdate,
        dependency:dependencies[row.id],dueState:recoveryDueState(row,day)})),scope:'mine',can_view_team:false,source:'motil_operational_commitments',feature_available:true},{headers:noStore});
    }catch{return NextResponse.json({error:'No se pudieron consultar los compromisos de recuperación'},{status:503,headers:noStore});}
  }

  // Authentication and organization are resolved on the server. Never accept
  // client-supplied organization IDs or assignees as access authority.
  const isAdmin = ctx.role === 'superadmin' || ctx.role === 'admin';
  const showTeam = isAdmin && request.nextUrl.searchParams.get('scope') === 'team';
  let query = ctx.supabase
    .from('motil_operational_commitments')
    .select('id, assignee_profile_id, title, detail, domain, priority, status, due_date, source_reference, resolution_note, updated_at')
    .eq('organization_id', ctx.organizationId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (!showTeam) query = query.eq('assignee_profile_id', ctx.userId);

  const { data, error } = await query;
  if (error) {
    // Feature rollout is schema-dependent. Do not interrupt the existing
    // operational inbox if this additive migration has not been applied yet.
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return NextResponse.json({
        items: [],
        scope: showTeam ? 'team' : 'mine',
        can_view_team: isAdmin,
        feature_available: false,
        reason: 'migration_pending',
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    console.error('[motil-commitments] read failed', error.code);
    return NextResponse.json({ error: 'No se pudieron consultar los compromisos' }, { status: 503 });
  }

  const permitted=new Map<string,boolean>();
  const rows=[];
  for(const row of data||[]){
    if(row.source_reference?.startsWith('recovery:')){
      const key=recoveryModule(row.domain);
      if(!key)continue;
      if(!permitted.has(key)){
        const level=await getModuleAccessLevel(ctx.userId,ctx.role,key);
        permitted.set(key,level==='ED'||level==='LEC');
      }
      if(!permitted.get(key))continue;
    }
    rows.push(row);
  }
  const profileIds = [...new Set(rows.map((row) => row.assignee_profile_id))];
  const people = profileIds.length
    ? await ctx.supabase
      .from('profiles')
      .select('id, full_name')
      .eq('organization_id', ctx.organizationId)
      .in('id', profileIds)
    : { data: [], error: null };
  if (people.error) {
    return NextResponse.json({ error: 'No se pudieron resolver los responsables' }, { status: 503 });
  }

  const names = new Map((people.data || []).map((p) => [p.id, p.full_name]));
  return NextResponse.json({
    items: rows.map((row) => ({
      ...row,
      resolution_note:displayRecoveryLinkNote(row.resolution_note),
      assignee_name: names.get(row.assignee_profile_id) || 'Responsable asignado',
      can_update: row.assignee_profile_id === ctx.userId || isAdmin,
    })),
    scope: showTeam ? 'team' : 'mine',
    can_view_team: isAdmin,
    source: 'motil_operational_commitments',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function PATCH(request: NextRequest) {
  const ctx = await getOrganizationContext(request);
  if (!ctx.ok) return ctx.response;

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' ? body.id : '';
  const status = typeof body?.status === 'string' ? body.status as CommitmentStatus : null;
  const note = typeof body?.note === 'string' ? body.note.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      || !status || !allowedStatuses.has(status) || note.length > 2000) {
    return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 });
  }
  if(isReservedRecoveryNote(note))return NextResponse.json({error:'Motivo reservado al flujo de validación de OT'},{status:400});
  if ((status === 'done' || status === 'blocked') && note.length < 8) {
    return NextResponse.json({ error: 'Indica el resultado o bloqueo (mínimo 8 caracteres)' }, { status: 400 });
  }

  const { data: current, error: readError } = await ctx.supabase
    .from('motil_operational_commitments')
    .select('id, assignee_profile_id, status, source_reference, domain, updated_at, created_by_profile_id, recovery_revision, recovery_asset_id, recovery_work_order_id, recovery_source_row_id')
    .eq('organization_id', ctx.organizationId)
    .eq('id', id)
    .maybeSingle();

  if (readError) return NextResponse.json({ error: 'No se pudo validar el compromiso' }, { status: 503 });
  if (!current) return NextResponse.json({ error: 'Compromiso no encontrado' }, { status: 404 });

  const isAdmin = ctx.role === 'superadmin' || ctx.role === 'admin';
  if (!isAdmin && current.assignee_profile_id !== ctx.userId) {
    return NextResponse.json({ error: 'No autorizado para actualizar este compromiso' }, { status: 403 });
  }
  if (current.source_reference?.startsWith('recovery:') && (status === 'done' || status === 'open' || current.status === 'done')) {
    return NextResponse.json({ error: 'El retorno debe confirmarse desde Recuperación de equipos con reporte validado.' }, { status: 409 });
  }
  const recovery=Boolean(current.source_reference?.startsWith('recovery:'));
  if(recovery){
    const key=recoveryModule(current.domain);
    if(!key)return NextResponse.json({error:'Área no verificable'},{status:403});
    const access=await requireModuleAccess(request,key,true);
    if(!access.authorized)return access.response;
    if(access.organizationId!==ctx.organizationId||access.user.id!==ctx.userId||!await activeRecoveryActor(ctx))return NextResponse.json({error:'No autorizado'},{status:403});
    if(!current.recovery_asset_id||!current.recovery_source_row_id)return NextResponse.json({error:'Vinculación pendiente de revisión'},{status:409});
    const verified=await loadVerifiedRecoveryLinks(ctx,[{id:current.id,created_by_profile_id:current.created_by_profile_id,recovery_revision:current.recovery_revision,recovery_asset_id:current.recovery_asset_id,recovery_source_row_id:current.recovery_source_row_id,recovery_work_order_id:current.recovery_work_order_id}]);
    if(!verified)return NextResponse.json({error:'No se pudo comprobar la vinculación'},{status:503});
    if(!verified.has(current.id))return NextResponse.json({error:'La OT no tiene vínculo validado con la falla'},{status:409});
  }
  if (current.status === 'done' && !isAdmin) {
    return NextResponse.json({ error: 'Un compromiso cerrado requiere revisión del administrador para reabrir' }, { status: 409 });
  }
  if (!isAdmin && status === 'open') {
    return NextResponse.json({ error: 'Sólo el administrador puede reabrir un compromiso' }, { status: 403 });
  }
  if (current.status === status) {
    return NextResponse.json({ error: 'El compromiso ya tiene ese estado' }, { status: 409 });
  }

  // Compare-and-swap avoids silent overwrites from concurrent users. The
  // database trigger logs the actor and transition in the same transaction.
  let update = ctx.supabase
    .from('motil_operational_commitments')
    .update({
      status,
      resolution_note: note || null,
      updated_by_profile_id: ctx.userId,
      updated_at: new Date().toISOString(),
    })
    .eq('organization_id', ctx.organizationId)
    .eq('id', id)
    .eq('status', current.status)
    .eq('assignee_profile_id', current.assignee_profile_id);
  if(recovery)update=update.eq('updated_at',current.updated_at).eq('domain',current.domain);
  const {data:updated,error:writeError}=await update.select('id, status, updated_at')
    .maybeSingle();

  if (writeError) {
    console.error('[motil-commitments] update failed', writeError.code);
    return NextResponse.json({ error: 'No se pudo actualizar el compromiso' }, { status: 503 });
  }
  if (!updated) return NextResponse.json({ error: 'El compromiso cambió; vuelve a cargar antes de continuar' }, { status: 409 });
  return NextResponse.json({ item: updated }, { headers: { 'Cache-Control': 'private, no-store' } });
}
