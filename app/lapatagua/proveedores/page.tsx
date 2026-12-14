import type { Metadata } from 'next';
import { SubcontractorPortal } from '@/components/subcontratistas/subcontractor-portal';

export const metadata: Metadata = {
  title: 'Portal de proveedores | La Patagua',
  description: 'Carga y seguimiento documental de empresas contratistas autorizadas.',
};

export default function LaPataguaProveedoresPage() {
  return <SubcontractorPortal />;
}
