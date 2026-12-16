import 'server-only';
import type { OrganizationSuccessContext } from '@/lib/api/organization-context';
import { minasGanttItems } from './gantt-progress';
import type { MinasGanttReview } from './minas-gantt-types';

export const minasGanttReviewColumns = 'id,unit_key,work_item_key,due_on,decision,reviewer_name,comment,evidence_reference,created_at';

export async function readMinasGanttReviews(context: OrganizationSuccessContext) {
  try {
    const results = await Promise.all(minasGanttItems.map(item => context.supabase
      .from('gantt_acceptance_reviews').select(minasGanttReviewColumns)
      .eq('organization_id', context.organizationId).eq('unit_key', 'minas_hito').eq('work_item_key', item.key)
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(5).overrideTypes<MinasGanttReview[], { merge: false }>()));
    if (results.some(result => result.error || !result.data)) return null;
    return results.flatMap(result => result.data ?? []);
  } catch {
    return null;
  }
}
