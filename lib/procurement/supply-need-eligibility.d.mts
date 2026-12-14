type Need = { organization_id: string; work_order_id: string; supply_need_id: string; supply_status: string | null; shortage_lines: number | string | null; procurement_request_id: string | null };
type Order = { organization_id: string; id: string; status: string | null; closed_at: string | null };
export function supplyNeedDisposition(need: Need, order?: Order | null): 'active' | 'historical' | 'linked' | 'review';
export function partitionSupplyNeeds<T extends Need>(needs: T[], orders: Order[]): { needs: T[]; historicalDebt: T[]; reviewRequired: T[] };
