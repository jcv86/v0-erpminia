'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowRight, ChevronDown, ClipboardCheck, PackageCheck, Search, Boxes } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useModuleAccess } from '@/hooks/use-module-access';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { StatePanel } from '@/components/ui/state-panel';
import { warehouseWorkGroups } from '@/lib/bodega/warehouse-workspace.mjs';
import {MotilCommitments} from '@/components/actions/motil-commitments';

const workIcons = [PackageCheck, Boxes, ClipboardCheck];

export function WarehouseToday() {
  const [openGroup,setOpenGroup] = useState<string|null>(null);
  return <section className="max-w-3xl space-y-6">
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold tracking-tight">Mi Bodega</h1>
      <p className="text-sm text-muted-foreground">¿Qué necesitas resolver hoy?</p>
    </header>
    <MotilCommitments area="Bodega"/>
    <div className="divide-y overflow-hidden rounded-lg border bg-card" aria-label="Trabajo diario de Bodega">
      {warehouseWorkGroups.map((group,index) => {
        const Icon=workIcons[index];
        const expanded=openGroup===group.key;
        return <section key={group.key} aria-label={group.label}>
          <button type="button" aria-expanded={expanded} aria-controls={'warehouse-group-'+group.key} onClick={()=>setOpenGroup(expanded?null:group.key)} className="flex min-h-20 w-full items-center gap-4 px-4 py-4 text-left hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true"/>
            <span className="min-w-0 flex-1"><span className="block text-base font-semibold">{group.label}</span><span className="mt-1 block text-sm text-muted-foreground">{group.description}</span></span>
            <ChevronDown className={'h-4 w-4 shrink-0 text-muted-foreground transition-transform '+(expanded?'rotate-180':'')} aria-hidden="true"/>
          </button>
          <div id={'warehouse-group-'+group.key} hidden={!expanded} className="divide-y border-t bg-muted/10">
            {group.tasks.map(task=><Link key={task.href} href={task.href} prefetch={false} className="flex items-center gap-3 px-4 py-3 pl-12 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{task.title}</span><span className="mt-1 block text-xs text-muted-foreground">{task.description}</span></span><ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
            </Link>)}
          </div>
        </section>;
      })}
    </div>
    <details className="rounded-lg border">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Más consultas y respaldos</summary>
      <div className="flex flex-col gap-3 border-t px-4 py-4 text-sm sm:flex-row sm:flex-wrap sm:gap-5">
        <Link className="underline underline-offset-4" href="/dashboard/bodega/documentos" prefetch={false}>Documentos</Link>
        <Link className="underline underline-offset-4" href="/dashboard/bodega?detalle=fuentes" prefetch={false}>Estado y respaldo de inventario</Link>
        <Link className="underline underline-offset-4" href="/dashboard/acciones" prefetch={false}>Mi trabajo</Link>
      </div>
    </details>
  </section>;
}

export function WarehouseAccessBoundary({children}: {children: ReactNode}) {
  const {ready, canView, error} = useModuleAccess();
  if (error) return <StatePanel tone="error" title="No se pudieron verificar tus permisos" description="Actualiza la página para volver a consultar tu acceso." />;
  if (!ready) return <StatePanel tone="loading" title="Cargando Bodega" />;
  if (!canView('bodega_inventario')) return <StatePanel tone="warning" title="No tienes acceso a Bodega" />;
  return <>{children}</>;
}

type Position = {stock_id:string;product_id:string;product_code:string;product_name:string;unit?:string|null;quantity_available:number|null;effective_quantity?:number|null;effective_source?:string;stock_status:string;operational_resolution?:string|null;laudus_reconciliation_state?:string|null};
type Inventory = {positions:Position[];diesel?:{hasConflict?:boolean}|null;sourceAuthority?:{state?:string}|null};
const inventoryFetcher = async (url:string):Promise<Inventory> => {
  const response=await fetch(url,{credentials:'include'});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data||!Array.isArray(data.positions)) throw new Error('No se pudo consultar el inventario.');
  return data;
};
const quantity=(value:number|null|undefined)=>value==null||!Number.isFinite(value)?'Sin dato':new Intl.NumberFormat('es-CL',{maximumFractionDigits:6}).format(value);
const stockLabels:Record<string,string>={healthy:'Saldo positivo',reorder:'Bajo mínimo',out_of_stock:'Saldo cero',negative:'Saldo negativo',expired:'Vencido',expiring:'Por vencer'};

export function WarehouseInventory() {
  const params=useSearchParams();
  const statusParam=params.get('status')||(params.get('dataHealth')==='negative_stock'?'negative':'all');
  const [status,setStatus]=useState(statusParam);
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  useEffect(()=>{setStatus(statusParam)},[statusParam]);
  useEffect(()=>{const timer=setTimeout(()=>setSearch(query.trim()),350);return()=>clearTimeout(timer)},[query]);
  const endpoint=useMemo(()=>{
    if(search.length<2&&status==='all')return null;
    const q=new URLSearchParams();
    if(search.length>=2)q.set('q',search);
    if(status!=='all')q.set('status',status);
    return '/api/inventory/intelligence?'+q.toString();
  },[search,status]);
  const {data,error,isLoading,mutate}=useSWR(endpoint,inventoryFetcher,{revalidateOnFocus:false,shouldRetryOnError:false});
  const rows=error?[]:(data?.positions||[]);
  return <section className="max-w-5xl space-y-4">
    <header className="space-y-1"><h1 className="text-2xl font-semibold">Inventario</h1><p className="text-sm text-muted-foreground">Busca un producto para revisar su saldo. Un saldo de referencia no confirma existencia física.</p></header>
    <div className="flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true"/><Input aria-label="Buscar código o producto" className="pl-9" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Código o nombre del producto"/></div>
      <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-full sm:w-52" aria-label="Estado de inventario"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">Todos los estados</SelectItem>{Object.entries(stockLabels).map(([key,label])=><SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select>
    </div>
    {!endpoint?<p className="py-6 text-sm text-muted-foreground">Escribe al menos dos caracteres o selecciona un estado.</p>:error?<StatePanel tone="error" title="No se pudo consultar el inventario" description="Vuelve a intentarlo. No se han cambiado saldos." actions={<Button variant="outline" onClick={()=>void mutate()}>Reintentar</Button>}/>:isLoading?<StatePanel tone="loading" title="Buscando productos"/>:rows.length===0?<StatePanel tone="neutral" title="No encontramos productos" description="Prueba con otro código, nombre o estado."/>:<>
      <p className="text-xs text-muted-foreground">Resultados mostrados: {rows.length}. Si no encuentras un producto, afina la búsqueda.</p>
      <div className="divide-y overflow-hidden rounded-lg border bg-card">{rows.map(row=>{
        const conflict=row.product_code.toLowerCase()==='combustible001'&&data?.diesel?.hasConflict;
        const reference=row.effective_source==='laudus'||data?.sourceAuthority?.state!=='motil_primary';
        const review=conflict||row.operational_resolution==='review'||row.laudus_reconciliation_state==='quantity_mismatch';
        const value=row.effective_quantity??row.quantity_available;
        return <Link key={row.stock_id} prefetch={false} href={'/dashboard/bodega/productos/'+row.product_id} className="grid gap-2 px-4 py-3 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
          <div className="min-w-0"><p className="font-medium break-words">{row.product_name}</p><p className="text-xs text-muted-foreground">{row.product_code}</p></div>
          <div className="text-sm sm:text-right"><p className="font-medium tabular-nums">{conflict?'En conciliación':quantity(value)+(value!=null&&row.unit?' '+row.unit:'')}</p><p className="text-xs text-muted-foreground">{reference?'Referencia, no stock físico':'Saldo registrado'}</p></div>
          <Badge variant={review?'destructive':'outline'}>{review?'Revisar diferencias':stockLabels[row.stock_status]||'Revisar'}</Badge>
        </Link>;
      })}</div>
    </>}
    <Link className="inline-flex text-sm underline underline-offset-4" href="/dashboard/bodega?detalle=fuentes" prefetch={false}>Ver respaldo completo de inventario</Link>
  </section>;
}
