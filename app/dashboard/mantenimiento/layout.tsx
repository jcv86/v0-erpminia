'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import useSWR from 'swr';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useModuleAccess } from '@/hooks/use-module-access';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

type ViewerMode = 'leadership' | 'planning' | 'execution' | 'general';
type ViewerContext = { mode?: ViewerMode };

type NavItem = { href: string; label: string; step?: number };

const flowItems: NavItem[] = [
  { href: '/dashboard/mantenimiento/planificacion', label: 'Planificar', step: 1 },
  { href: '/dashboard/mantenimiento/ordenes-trabajo', label: 'Órdenes', step: 2 },
  { href: '/dashboard/mantenimiento/ordenes-trabajo/cierre', label: 'Cierre', step: 3 },
];

const supportItems: NavItem[] = [
  { href: '/dashboard/mantenimiento', label: 'Resumen' },
  { href: '/dashboard/acciones', label: 'Mi trabajo' },
  { href: '/dashboard/bodega/materiales-mantenimiento', label: 'Materiales de OT' },
  { href: '/dashboard/mantenimiento/torre-control', label: 'Torre de control' },
  { href: '/dashboard/mantenimiento/ordenes-trabajo/imputacion', label: 'Imputación' },
  { href: '/dashboard/mantenimiento/equipos', label: 'Activos' },
  { href: '/dashboard/mantenimiento/maestranza', label: 'Maestranza' },
  { href: '/dashboard/mantenimiento/residuos', label: 'Residuos' },
  { href: '/dashboard/mantenimiento/personal', label: 'Personal' },
  { href: '/dashboard/mantenimiento/indicadores', label: 'Indicadores' },
  { href: '/dashboard/mantenimiento/fuentes', label: 'Fuentes' },
  { href: '/dashboard/mantenimiento/laudus', label: 'Laudus' },
];

const roleNavigation: Record<ViewerMode, { flow: string[]; support: string[] }> = {
  leadership: {
    flow: ['Planificar', 'Órdenes', 'Cierre'],
    support: ['Resumen', 'Mi trabajo', 'Materiales de OT', 'Torre de control', 'Imputación', 'Activos', 'Maestranza', 'Residuos', 'Personal', 'Indicadores', 'Fuentes', 'Laudus'],
  },
  planning: {
    flow: ['Planificar', 'Órdenes'],
    support: ['Resumen', 'Mi trabajo', 'Materiales de OT', 'Torre de control', 'Activos', 'Fuentes', 'Laudus'],
  },
  execution: {
    flow: ['Órdenes', 'Cierre'],
    support: ['Resumen', 'Mi trabajo', 'Torre de control'],
  },
  general: {
    flow: ['Planificar', 'Órdenes', 'Cierre'],
    support: ['Resumen', 'Mi trabajo', 'Materiales de OT', 'Imputación', 'Activos', 'Maestranza', 'Residuos', 'Personal', 'Indicadores', 'Fuentes'],
  },
};

const assetViewPrefixes = [
  '/dashboard/mantenimiento/disponibilidad',
  '/dashboard/mantenimiento/costos',
  '/dashboard/mantenimiento/neumaticos',
  '/dashboard/mantenimiento/componentes-mayores',
  '/dashboard/mantenimiento/fichas-tecnicas',
  '/dashboard/mantenimiento/documentos/expedientes',
  '/dashboard/mantenimiento/centro-costo',
  '/dashboard/mantenimiento/vehiculos',
  '/dashboard/mantenimiento/ciclo-vida',
  '/dashboard/mantenimiento/data-readiness',
];

const planningPrefixes = [
  '/dashboard/mantenimiento/campanas',
  '/dashboard/mantenimiento/confiabilidad',
  '/dashboard/mantenimiento/bom',
  '/dashboard/mantenimiento/planes-estandar',
  '/dashboard/mantenimiento/retroalimentacion-renovacion',
  '/dashboard/mantenimiento/aplicacion-retroalimentacion',
  '/dashboard/mantenimiento/aprobacion-retroalimentacion',
  '/dashboard/mantenimiento/verificacion-retroalimentacion',
  '/dashboard/mantenimiento/seguimiento-excepciones',
  '/dashboard/mantenimiento/estrategia',
];

const fetcher = async <T,>(url: string): Promise<T> => {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'No fue posible cargar el contexto de mantenimiento.');
  return payload as T;
};

function isFlowActive(pathname: string, href: string) {
  if (href === '/dashboard/mantenimiento/planificacion') {
    return pathname === href || pathname.startsWith(`${href}/`) || planningPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  }
  if (href === '/dashboard/mantenimiento/ordenes-trabajo') {
    return (
      (pathname === href || pathname.startsWith(`${href}/`)) &&
      !pathname.startsWith('/dashboard/mantenimiento/ordenes-trabajo/imputacion') &&
      !pathname.startsWith('/dashboard/mantenimiento/ordenes-trabajo/cierre')
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function isSupportActive(pathname: string, href: string) {
  if (href === '/dashboard/mantenimiento') return pathname === href;
  if (href === '/dashboard/mantenimiento/equipos') {
    return pathname === href || pathname.startsWith(`${href}/`) || assetViewPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MaintenanceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { canView, ready } = useModuleAccess();
  const { data: viewer } = useSWR<ViewerContext>(
    '/api/maintenance/viewer-context',
    (url) => fetcher<ViewerContext>(url),
    { revalidateOnFocus: false },
  );
  const mode: ViewerMode = viewer?.mode || 'general';
  const allowed = roleNavigation[mode];
  const visibleFlowItems = flowItems.filter((item) => allowed.flow.includes(item.label));
  const visibleSupportItems = supportItems.filter((item) =>
    allowed.support.includes(item.label) &&
    (item.href !== '/dashboard/bodega/materiales-mantenimiento' || (ready && canView('bodega_inventario'))));
  const visibleSupportPrimary = visibleSupportItems.filter((item) => ['Resumen', 'Mi trabajo', 'Activos'].includes(item.label));
  const visibleSupportSecondary = visibleSupportItems.filter((item) => !['Resumen', 'Mi trabajo', 'Activos'].includes(item.label));
  const secondaryActive = visibleSupportSecondary.some((item) => isSupportActive(pathname, item.href)) || pathname.startsWith('/dashboard/legal/hse-controls');

  return (
    <div className="space-y-5">
      <section className="border-b border-border" aria-label="Flujo de Mantenimiento">
        <div className="flex min-h-12 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <nav className="flex shrink-0 items-stretch" aria-label="Flujo operacional de Mantenimiento">
            {visibleFlowItems.map((item, index) => {
              const active = isFlowActive(pathname, item.href);
              return (
                <div key={item.href} className="flex shrink-0 items-center">
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'relative inline-flex min-h-12 shrink-0 items-center gap-1.5 px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                      active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span className={cn('text-[9px] font-semibold tracking-[0.12em]', active ? 'text-primary' : 'text-muted-foreground/60')}>
                      {String(item.step).padStart(2, '0')}
                    </span>
                    <span className="whitespace-nowrap">{item.label}</span>
                    {active ? <span className="absolute inset-x-2.5 bottom-0 h-0.5 bg-primary" aria-hidden="true" /> : null}
                  </Link>
                  {index < visibleFlowItems.length - 1 ? <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/35" aria-hidden="true" /> : null}
                </div>
              );
            })}
          </nav>

          {visibleSupportItems.length > 0 ? <>
            <div className="mx-2 my-3 w-px shrink-0 bg-border" aria-hidden="true" />
            <div className="flex shrink-0 items-stretch">
              <span className="flex items-center px-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/55">Soporte</span>
              <nav className="flex items-stretch" aria-label="Soporte de Mantenimiento">
                {visibleSupportPrimary.map((item) => {
                  const active = isSupportActive(pathname, item.href);
                  return <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'relative inline-flex min-h-12 shrink-0 items-center px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                      active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span className="whitespace-nowrap">{item.label}</span>
                    {active ? <span className="absolute inset-x-2.5 bottom-0 h-0.5 bg-primary" aria-hidden="true" /> : null}
                  </Link>;
                })}
              </nav>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Más opciones de Mantenimiento"
                    className={cn(
                      'inline-flex min-h-12 items-center gap-1 px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                      secondaryActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    Más <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                  {visibleSupportSecondary.map((item) => <DropdownMenuItem key={item.href} asChild>
                    <Link href={item.href} aria-current={isSupportActive(pathname, item.href) ? 'page' : undefined}>{item.label}</Link>
                  </DropdownMenuItem>)}
                  <DropdownMenuItem asChild><Link href="/dashboard/legal/hse-controls">Consultar HSE</Link></DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </> : null}
        </div>
      </section>
      {children}
    </div>
  );
}
