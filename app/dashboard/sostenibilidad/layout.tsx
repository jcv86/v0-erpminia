'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const domainItems = [
  { label: 'Resumen', href: '/dashboard/sostenibilidad', exact: true },
  { label: 'Seguridad y salud', href: '/dashboard/sostenibilidad/prevencion-riesgos' },
  { label: 'Cumplimiento minero', href: '/dashboard/sostenibilidad/compliance' },
  { label: 'Medio ambiente', href: '/dashboard/sostenibilidad/medio-ambiente' },
  { label: 'Comunidades', href: '/dashboard/sostenibilidad/comunidades' },
];

const supportItems = [
  { label: 'Calendario', href: '/dashboard/sostenibilidad/calendario' },
  { label: 'Documentos', href: '/dashboard/sostenibilidad/documentos' },
];

function isActive(pathname: string, href: string, exact = false) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

export default function SostenibilidadLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const supportActive = supportItems.some((item) => isActive(pathname, item.href));

  return (
    <div className="space-y-5">
      <section className="border-b border-border" aria-label="Área de Sostenibilidad y HSE">
        <div className="flex min-h-12 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="flex shrink-0 items-stretch">
            <span className="flex items-center px-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/55">
              Ámbitos
            </span>
            <nav className="flex items-stretch" aria-label="Ámbitos de Sostenibilidad y HSE">
              {domainItems.map((item) => {
                const active = isActive(pathname, item.href, item.exact);
                return (
                  <Link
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
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="mx-2 my-3 w-px shrink-0 bg-border" aria-hidden="true" />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Soporte de Sostenibilidad y HSE"
                className={cn(
                  'inline-flex min-h-12 shrink-0 items-center gap-1 px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                  supportActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Más <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              {supportItems.map((item) => <DropdownMenuItem key={item.href} asChild>
                <Link href={item.href} aria-current={isActive(pathname, item.href) ? 'page' : undefined}>{item.label}</Link>
              </DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </section>
      {children}
    </div>
  );
}
