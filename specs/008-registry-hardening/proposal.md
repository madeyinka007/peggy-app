# Slice 8 Proposal: Registry Hardening (API)

**Source**: Slice 7 recorded follow-ups (tasks.md Notes a–c) + T117 Verify-Live findings (research.md 2026-11-08).

## Candidate Items

1. **updateField validation parity** (R-07-02): `packages/auth/src/fields.ts:updateField` spreads unchecked. Add `isReservedFieldName` + `isValidFieldType` checks matching `createField` (422 `Reserved field name` / `Invalid field type`). Service tests.
2. **UUID param validation** (T117 finding 4): non-UUID `:fieldId` crashes API process (unhandled uuid parse in `updateField`). Validate id params → 400 at route or service boundary. Applies to field PUT/DELETE (both owners), possibly type/component id params.
3. **Ownership check `:id` vs `:fieldId`** (R-07-07 item 3): `updateField(req.params.fieldId, ...)` ignores owner `:id`. Enforce field belongs to owner → 404 otherwise. Prevents cross-owner writes.
4. **`force` semantics decision** (R-07-03): `deleteContentType(id, _force)` ignores `?force`. Either implement real semantics (outright rejected before as destructive — needs its own spec) or remove the param to stop implying capability. Recommendation: remove `_force` param + document FK-restrict as the guard.
5. **Permanence disclosure** (T117 findings 2–3): soft-deleted docs + deprecated fields permanently block type/component deletes (409 forever). No code change necessarily — but spec/UX should surface "has history" distinctly from "has live documents". May belong in Slice 8 or a UI polish slice.

## Suggested Scope

- **In**: items 1–3 (all `packages/auth` + `apps/api` route validation, service/integration tests, no admin changes except error-mapper if new coded shapes appear).
- **Decision needed**: item 4 (remove vs implement force).
- **Deferred/UI**: item 5 unless you want contract + admin copy in this slice.

## Open Questions for You

- Confirm slice name/number: `008-registry-hardening`?
- Item 4: remove `force` param or spec real force-delete?
- Item 5: in scope (contract + admin copy) or docs-only?
