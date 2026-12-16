'use client';

import { createContext, useCallback, useContext, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, X } from 'lucide-react';
import { useModuleAccess } from '@/hooks/use-module-access';
import { hideWarehouseOperationalPeriod } from '@/lib/bodega/warehouse-workspace.mjs';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type DashboardPeriodValue = { month:string|null; query:string; setMonth:(month:string|null)=>void };
const DashboardPeriodContext=createContext<DashboardPeriodValue>({month:null,query:'',setMonth:()=>undefined});

export function DashboardPeriodProvider({children}:{children:React.ReactNode}){
  const router=useRouter(); const pathname=usePathname(); const searchParams=useSearchParams();
  const {ready,error,cargoName,canView}=useModuleAccess();
  const hideWarehousePeriod=hideWarehouseOperationalPeriod({pathname,detail:searchParams.get('detalle'),ready,accessError:Boolean(error),canViewInventory:canView('bodega_inventario'),cargoName});
  const raw=searchParams.get('month');
  const month=!hideWarehousePeriod&&raw&&/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)?raw:null;
  const setMonth=useCallback((next:string|null)=>{
    if(hideWarehousePeriod)return;
    const params=new URLSearchParams(searchParams.toString());if(next)params.set('month',next);else params.delete('month');const query=params.toString();router.replace(query?`${pathname}?${query}`:pathname,{scroll:false});
  },[hideWarehousePeriod,pathname,router,searchParams]);
  const value=useMemo(()=>({month,query:month?`month=${month}`:'',setMonth}),[month,setMonth]);
  const monthOptions=useMemo(()=>Array.from({length:72},(_,index)=>{const date=new Date();date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()-index);const value=`${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`;const label=new Intl.DateTimeFormat('es-CL',{month:'long',year:'numeric',timeZone:'UTC'}).format(date);return {value,label};}),[]);
  return <DashboardPeriodContext.Provider value={value}>
    {hideWarehousePeriod || pathname.startsWith('/dashboard/mensajes') ? null : <div className="border-b border-border/60 bg-background px-4 py-2.5 md:px-6 xl:px-8">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm"><CalendarDays className="h-4 w-4 text-muted-foreground"/><span className="font-medium">Período global</span><span className="text-muted-foreground">{month?new Intl.DateTimeFormat('es-CL',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}-01T12:00:00Z`)):'Todo el histórico'}</span></div>
        <div className="flex items-center gap-2"><Select value={month||'all'} onValueChange={(next)=>setMonth(next==='all'?null:next)}><SelectTrigger aria-label="Filtrar dashboard por mes" className="h-8 w-[190px]"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">Todo el histórico</SelectItem>{monthOptions.map(option=><SelectItem key={option.value} value={option.value} className="capitalize">{option.label}</SelectItem>)}</SelectContent></Select>{month?<Button variant="ghost" size="sm" onClick={()=>setMonth(null)}><X className="h-4 w-4"/>Todo</Button>:null}</div>
      </div>
    </div>}
    {children}
  </DashboardPeriodContext.Provider>;
}

export function useDashboardPeriod(){return useContext(DashboardPeriodContext);}
export function periodUrl(path:string,month:string|null){return month?`${path}${path.includes('?')?'&':'?'}month=${month}`:path;}
