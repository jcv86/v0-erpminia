-- Nullable, metadata-only checkpoint on the existing private group table.
-- No message mutation, grants or policy changes.
set local lock_timeout = '3s';
alter table public.motil_whatsapp_groups
  add column if not exists history_checked_at timestamptz,
  add column if not exists history_sync_state jsonb;
comment on column public.motil_whatsapp_groups.history_checked_at is 'Successful observation of the available provider history, separate from message receipt time.';
comment on column public.motil_whatsapp_groups.history_sync_state is 'Private reconciliation metadata and exact previous checkpoint; never exposed directly to browser clients.';
