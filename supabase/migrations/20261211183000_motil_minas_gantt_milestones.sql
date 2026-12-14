ALTER TABLE public.gantt_acceptance_reviews
  ADD COLUMN work_item_key text,
  ADD COLUMN due_on date,
  ADD CONSTRAINT gantt_review_item_scope CHECK (
    (unit_key <> 'minas_hito' AND work_item_key IS NULL AND due_on IS NULL)
    OR (unit_key = 'minas_hito' AND work_item_key IS NOT NULL AND work_item_key ~ '^minas-[a-z-]+$'
      AND due_on IS NOT NULL AND (decision <> 'accepted' OR NULLIF(btrim(evidence_reference), '') IS NOT NULL))
  );

CREATE INDEX gantt_review_item_history_idx ON public.gantt_acceptance_reviews
  (organization_id, work_item_key, created_at DESC, id DESC) WHERE unit_key = 'minas_hito';
