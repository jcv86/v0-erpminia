import type { Metadata } from 'next';
import { REVIEW_MINES } from '@/lib/maintenance/reported-availability-review.mjs';
import { AvailabilityReviewWorklist } from '@/components/maintenance/availability-review-worklist';

export const metadata: Metadata = { title: 'Revisión de disponibilidad' };

export default async function AvailabilityReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ corte?: string | string[]; faena?: string | string[] }>;
}) {
  const { corte, faena } = await searchParams;
  return <AvailabilityReviewWorklist initialCutoff={typeof corte === 'string' ? corte : ''}
    initialMine={typeof faena === 'string' && REVIEW_MINES.includes(faena) ? faena : ''} />;
}
