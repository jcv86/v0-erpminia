export type MinasGanttReview = {
  id: string;
  unit_key: 'minas_hito';
  work_item_key: string;
  due_on: string;
  decision: 'accepted' | 'changes_requested';
  reviewer_name: string;
  comment: string;
  evidence_reference: string | null;
  created_at: string;
};
