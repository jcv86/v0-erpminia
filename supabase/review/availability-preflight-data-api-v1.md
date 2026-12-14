# Availability metadata audit via Data API

**Review only.** No production database login or existing credentials are modified. The reviewed availability candidate remains byte-identical (`95243151569cfa11c7c7e1e570df541dc4af8d26`).

## Source-owned authorization

The new transport uses the fixed `public.motil_preflight_catalog_v1` RPC. It is a STABLE SECURITY INVOKER wrapper around a private, static SECURITY DEFINER catalog function. The private authorization table has RLS and no API-role access. The RPC accepts only an anonymous Data API POST in a read-only transaction, authenticated by a short-lived HMAC. No Auth user, password, privileged JWT, operational row reads, SQL payload or raw function body is accepted or returned. The proof is bound to the project, approved main SHA, stage, version, GitHub run ID and timestamp; it expires after 120 seconds. Replaying a proof within the window can only repeat the same bounded metadata read. The independent approval and no-replay dispatch ledger remain mandatory. The private binding expires within 24 hours and defaults disabled.

## Administrator setup (after review)

1. Verify the current MOTIL source commit, protected GitHub environment and Data API exposed schemas. Do not expose the private schema or `net`. Install the exact reviewed SQL transport blob after separate authorization. Confirm the private helper and binding are not reachable by Data API schema exposure, no default grants expose the table or Vault, and unauthorized RPC calls are denied. No availability migration is applied here.
2. Generate a **new** independent 32-byte random key as 64 lowercase hex characters in a trusted administrator environment. Store it directly in Supabase Vault (new secret) and the protected GitHub environment secret `MOTIL_MIGRATION_AUDIT_SIGNING_KEY`; never paste it into chat, logs, SQL source or a repository. Record only the Vault secret UUID. Existing keys remain unchanged.
3. Set protected environment variables `MOTIL_MIGRATION_AUDIT_PUBLISHABLE_KEY` (MOTIL's existing public publishable key) and `MOTIL_MIGRATION_AUTHORIZED_SHA` (exact newly reviewed main SHA). No service-role key or direct DB URL. Only the new audit signing key is secret.
4. As the database administrator, configure the single private authorization record: Vault UUID, exact SHA, stage, version (empty for preflight, exact 14-digit migration version for postcheck), authorized_at, expires_at within 24 hours, and enabled=true. No insert until the deployment is approved. Disable or let expire to revoke. Do not retrieve the plaintext Vault key during verification.
5. Workspace must adopt the new exact workflow and validator blob hashes through a separately reviewed policy/constraint update before allowing dispatch. Keep flags off until credential exposure risk is resolved or explicitly accepted and all source gates pass. GitHub human review with exact comment remains required on every run. No test dispatch is part of provisioning.

The receipt is `PASS_METADATA_ONLY`, never an operational activation certificate. Verify actual Data API STABLE/read-only transaction behavior and denial cases on an isolated Supabase environment before production installation. The SQL-only synthetic lab uses PostgreSQL + pgcrypto with a mocked Vault view; it is not proof of actual Supabase gateway or encrypted Vault integration.
