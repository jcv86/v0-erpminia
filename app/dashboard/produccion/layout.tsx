'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useMemo } from 'react';
import { usePathname } from 'next/navigation';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useModuleAccess } from '@/hooks/use-module-access';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

type ProductionLane = 'flow' | 'technical';

type ProductionItem = {
  href: string;
  label: string;
  lane: ProductionLane;
  step?: number;
  moduleKey?: string;
  anyModuleKeys?: string[];
};

const items: ProductionItem[] = [
  { href: '/dashboard/produccion', label: 'Resumen', lane: 'flow', step: 1, moduleKey: 'prod_operaciones' },
  { href: '/dashboard/produccion/minas', label: 'Producción diaria', lane: 'flow', step: 2, moduleKey: 'prod_operaciones' },
  { href: '/dashboard/produccion/inteligencia', label: 'Mina / Sector', lane: 'flow', step: 3, moduleKey: 'prod_operaciones' },
  { href: '/dashboard/produccion/sondaje', label: 'Perforación', lane: 'flow', step: 4, anyModuleKeys: ['prod_sondaje_exploracion', 'prod_sondaje_produccion'] },
  { href: '/dashboard/produccion/transporte-mineral', label: 'Transporte', lane: 'flow', step: 5, moduleKey: 'prod_operaciones' },
  { href: '/dashboard/produccion/planta-metalurgia', label: 'Planta / Metalurgia', lane: 'flow', step: 6, moduleKey: 'prod_operaciones' },
  { href: '/dashboard/produccion/geologia', label: 'Geología', lane: 'technical', moduleKey: 'prod_geologia' },
  { href: '/dashboard/produccion/topografia', label: 'Topografía', lane: 'technical', moduleKey: 'prod_topografia' },
  { href: '/dashboard/produccion/quimica', label: 'Química', lane: 'technical', moduleKey: 'prod_quimica' },
  { href: '/dashboard/produccion/fuentes', label: 'Fuentes', lane: 'technical', moduleKey: 'prod_operaciones' },
  { href: '/dashboard/produccion/trazabilidad', label: 'Trazabilidad', lane: 'technical', moduleKey: 'prod_operaciones' },
];

function isItemActive(pathname: string, item: ProductionItem) {
  return item.href === '/dashboard/produccion'
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export default function ProduccionLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { enforced, canView } = useModuleAccess();

  const visibleItems = useMemo(() => {
    if (!enforced) return items;
    return items.filter((item) => {
      if (item.anyModuleKeys?.length) return item.anyModuleKeys.some((key) => canView(key));
      if (item.moduleKey) return canView(item.moduleKey);
      return true;
    });
  }, [enforced, canView]);

  const flowItems = visibleItems.filter((item) => item.lane === 'flow');
  const technicalItems = visibleItems.filter((item) => item.lane === 'technical');
  const technicalActive = technicalItems.some((item) => isItemActive(pathname, item));

  return (
    <div className="space-y-5">
      <section className="border-b border-border" aria-label="Flujo de Producción">
        <div className="flex min-h-12 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {flowItems.length ? (
            <nav className="flex shrink-0 items-stretch" aria-label="Flujo operacional de Producción">
              {flowItems.map((item, index) => {
                const active = isItemActive(pathname, item);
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
                    {index < flowItems.length - 1 ? <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/35" aria-hidden="true" /> : null}
                  </div>
                );
              })}
            </nav>
          ) : null}

          {flowItems.length && technicalItems.length ? <div className="mx-2 my-3 w-px shrink-0 bg-border" aria-hidden="true" /> : null}

          {technicalItems.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Control técnico de Producción"
                  className={cn(
                    'inline-flex min-h-12 shrink-0 items-center gap-1 px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                    technicalActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Más <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48" aria-label="Control técnico">
                {technicalItems.map((item) => <DropdownMenuItem key={item.href} asChild>
                  <Link href={item.href} aria-current={isItemActive(pathname, item) ? 'page' : undefined}>{item.label}</Link>
                </DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </section>
      {children}
    </div>
  );
}
