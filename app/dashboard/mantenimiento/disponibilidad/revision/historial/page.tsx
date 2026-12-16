import type { Metadata } from 'next';
import { AvailabilityDecisionHistory } from '@/components/maintenance/availability-review-worklist';

export const metadata: Metadata = { title: 'Historial de comprobantes de disponibilidad' };

export default function AvailabilityDecisionHistoryPage() {
  return <AvailabilityDecisionHistory />;
}
