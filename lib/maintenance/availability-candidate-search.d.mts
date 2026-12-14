export function parseAvailabilityCandidateQuery(raw: unknown): string | null;
export function availabilityCandidateFilter(raw: unknown): string | null;
export const AVAILABILITY_CANDIDATE_LIMIT: number;

export function availabilityCandidateMatchFields(raw: unknown, candidate: Record<string, unknown>): Array<{ field: string; value: string; terms: string[] }>;
