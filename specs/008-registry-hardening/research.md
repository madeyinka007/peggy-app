# Research: Registry Hardening (Slice 8)

## R-08-01 — `updateField` validation gap (exact location)

- `packages/auth/src/fields.ts:updateField` (line ~149) spreads `data` into the update with no checks.
- `createField` (same file, lines ~37–41) guards: `isReservedFieldName(data.name)` → `Reserved field name: ${name}`; `!isValidFieldType(data.fieldType)` → `Invalid field type: ${type}` (both 422 via route error mapping — verify route mapping in R-08-04).
- Helpers available: `isReservedFieldName` (from `./content-types.js`), `isValidFieldType` (local, `VALID_FIELD_TYPES` set, line ~8).
- Parity rule: validate only keys present in the patch (a label-only patch must not fail on the existing name/type). If patch contains `name`, check reserved; if `fieldType`, check valid.

## R-08-02 — UUID crash mechanism

- T117 live: `PUT /content-types/ct-x/fields/f-x` killed the process — `invalid input syntax for type uuid: "f-x"` thrown inside drizzle's query builder (`updateField`), unhandled, crashing the tsx watch process.
- Fix at route level: validate `req.params.id` / `:fieldId` with a UUID check before calling the service → 400 `{"error":"Invalid id: <param>"}` (message TBD, must be new — admin will render it as a generic banner, acceptable for a never-legit input).
- Scope: all registry mutation routes (`content-types.ts`, `components.ts` — type/component/field PUT+DELETE). Read routes optional (GETs with bad UUIDs likely 500 the same way — check during implementation; include if trivial).

## R-08-03 — Ownership check gap

- `contentTypesRouter.put("/content-types/:id/fields/:fieldId")` calls `updateField(req.params.fieldId, req.body)` — `:id` unused. Same in DELETE + both component routes (`components.ts:84,92`).
- Design: extend `updateField`/`deleteField` to accept the owner (`{ contentTypeId }` or `{ componentId }`) and return null (→ 404) on mismatch. Single-query: `WHERE id AND owner` or fetch-then-compare; prefer fetch-then-compare to also cover the validation reads (one extra SELECT is negligible here).
- Note `deleteField` currently re-fetches the row already (for deprecation) — owner check slots in naturally.

## R-08-04 — `force` removal + error-shape inventory

- `deleteContentType(id, _force = false)` (`content-types.ts:83`); route passes `req.query.force`? Verify during implementation — remove both ends.
- Existing route error mapping (do not change): 422s from createField pass through as `{"error": msg}` (T117 observed); 404 via null-check; 409 FK/component-ref via unhandled throw caught where? Verify: type delete 409 observed live — check whether the route has try/catch or Express default handler shapes it.
- New 400 (UUID) shape must match the `{"error": string}` envelope the admin's `ApiRequestError` parses.

## R-08-05 — Test grounding

- Existing: `packages/auth/src/content-types.integration.test.ts` (T057 pattern, TRUNCATE in beforeEach, `DATABASE_URL` env). New tests follow the same file or a new `registry-hardening.integration.test.ts`.
- Unit-testable without DB: `isReservedFieldName`/`isValidFieldType` branches via service tests still need DB (drizzle client construction) — follow the integration pattern; no pure-unit harness exists in this package.

## Verify-Live Results (2026-11-08, API on :3000, DB `peggy_slice8` — created, migrated, dropped after run)

- **SC-801 PASS**: reserved rename → 422 `{"error":"Error: Reserved field name: id"}`; invalid type → 422 `{"error":"Error: Invalid field type: nonsense"}`; label-only → 200 with label applied. (Note: error envelope carries the `Error:` prefix — matches the create-route mapping the admin already parses; no client change needed.)
- **SC-802 PASS**: T117 repro `PUT /content-types/ct-x/fields/f-x` → 400 `{"error":"Invalid id: ct-x"}`, API alive after (list → 200). All 12 malformed-id positions → 400 (type GET/PUT/DELETE, type-field POST/GET-list/PUT/DELETE, component PUT/DELETE, component-field POST/PUT/DELETE incl. field routes + versions list). Well-formed unknown UUID → 404. No crash, no 500.
- **SC-803 PASS**: cross-owner PUT (gadget field under widget URL) → 404, field label unchanged, neither owner's version bumped; legit owner PUT → 200 + version v2→v3; cross-owner DELETE → 404, row kept (1 field still listed). Component legs: component field under type URL → 404, type field under component URL → 404, legit component PUT → 200.
- **SC-804 PASS**: grep gate — zero `force`/`_force` hits in `packages/auth/src/{content-types,fields}.ts` + both route files (media `?force` is a separate real feature, untouched). Doc-free type `DELETE ?force=true` → 204 (unknown query param ignored by Express). Type with live document → 409 FK error with and without `?force=true` (identical bodies). T117 permanence note re-confirmed: FK error shape unchanged, refusal-slot rendering unaffected.

### Env notes

- Port :3000 was occupied by a stale API instance (pointing at dev `peggy` DB) when this run started — same EADDRINUSE masking class as T117 finding 4. Killed it, booted the scratch-DB instance, verified `peggy api listening on 3000` in the log before proceeding.
- Fresh better-auth signups carry `isSuperAdmin: false` in the cookie cache (`cookieCache` enabled in `auth.ts:48`) — promoting the user in the DB requires a fresh sign-in before the flag takes effect. Scratch user + promotion + locale seed; scratch DB dropped, no residue (types with document history would have been undeletable, so all validation types were doc-free except the one `article` type with a live doc — dropped via `DROP DATABASE`).
