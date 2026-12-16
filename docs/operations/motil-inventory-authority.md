# MOTIL Operational Inventory Authority

**Status:** The Central (002) append-only movement book is deployed and its schema is installed in production. The ledger remains empty: no opening balances or movements have been posted. The count flow can show matched Laudus quantities as references and attach private photo evidence; the controlled 10–15 material pilot still requires real physical counts and independent review.

## Decision

MOTIL is the operational system of record for warehouse balances, stock movements, maintenance material requirements, and the operational cost trace that follows those movements. Laudus remains an external evidence and accounting reference during reconciliation. Laudus quantities must not be copied into an available MOTIL balance automatically.

## Canonical data contract

- A balance is scoped to organization, warehouse, canonical product, and unit of measure. Location/bin may be recorded when known.
- A physical count is recorded from the MOTIL catalog independently of Laudus, including when Laudus has no matching quantity or its value is stale or disputed.
- A matched Laudus quantity may be shown beside the item to speed identification and comparison, but it is never copied into the physical-count field or MOTIL balance.
- The first pilot is scoped to Central (002) and requires an active, assigned counter; a different assigned verifier must review the result.
- Count evidence and reviews are immutable. Approval means ready for opening-balance posting; it does not make stock available until the operational ledger supports the confirmed unit precision.
- Count evidence may include a private, organization-scoped photo plus a location/reference note; it is visible only to assigned Bodega verifiers.
- The counted quantity is evidence first. An authorized warehouse verifier confirms product identity, unit, warehouse, quantity, and evidence before MOTIL accepts it as an opening balance.
- Each accepted opening balance and subsequent receipt, issue, return, transfer, or adjustment is an attributable, idempotent movement. Current stock is derived from those movements and the accepted opening balance.
- For MOTIL pilot receipts, the entered guide/document reference is stored in the movement book's `reference_doc` field; the operator's note remains separate in `reason`.
- Laudus observations remain separate, timestamped comparison evidence. They never overwrite a MOTIL balance.
- Legacy rows without a validated warehouse assignment remain historical/unassigned. They are excluded from available-to-reserve stock until explicitly reconciled.
- Unknown, uncounted, ambiguous-identity, stale, or unit-conflicted quantities remain visibly unverified. They are never silently treated as zero or as available stock.
- The transition must not block the existing mechanic work-order completion flow.

## Maintenance and warehouse flow

1. Bodega selects an active, validated MOTIL product and records the observed quantity, unit, and optional evidence in Central (002).
2. MOTIL stores the count as immutable evidence, independent of Laudus.
3. A second assigned verifier approves the count for opening or requests a recount; neither action changes available stock.
4. After quantity precision and movement-ledger changes are validated, the approved count can be posted idempotently as a MOTIL opening balance.
5. Maintenance then uses verified MOTIL balances for material requirements, reservations, issues, delivery, installation, and return.
6. Purchases and receipts enter MOTIL operational history. Any Laudus reference is reconciled separately and cannot replace the MOTIL movement record.
7. LECV reports product maturity, adoption, reconciliation coverage, and measured outcomes; unproven savings remain unclaimed.

## Ownership

- Project lead on the customer side coordinates area decisions and acceptance.
- Warehouse lead owns physical counts, identity/unit confirmation, and warehouse evidence.
- N3uralia engineering translates approved workflows into data models, controls, integrations, and product changes.
- Area supervisors retain authority over work-order and material decisions.

## Rollout and release gates

1. Select 10–15 physically present Central (002) items from the Laudus-reference list.
2. Record their physical counts in MOTIL with the optional photo/location evidence; a different assigned verifier approves each count.
3. Post only those approved counts as opening balances; Laudus quantities remain comparison data.
4. Record a real receipt for a pilot material with its document/reference and warehouse attribution.
5. Connect verified MOTIL balances to reservation, issue, return, and work-order cost paths.
6. Extend the same controlled model to other warehouses and purchasing/receipt workflows.
7. Verify tenant boundaries, verifier permissions, idempotency, unit precision, movement auditability, and preservation of the existing work-order close flow before broader release.

The deployed count-and-review workflow does not change production balances. The movement book and RPC are installed, but opening remains restricted to a count approved by a different assigned verifier, a new/zero Central stock position, and the first 15 products. Receipts require an active pilot product and a source reference; adjustments require a new independently approved physical count and cannot reduce stock below reservations. Voucher deliveries that enter the existing stock-reconciliation queue are visible as physical evidence but have zero posted stock effect until reconciliation. The implementation must not bulk-canonicalize Laudus quantities or unassigned legacy rows.
