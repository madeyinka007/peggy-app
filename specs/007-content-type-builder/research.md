# Research: Content-Type Builder Mutations (Slice 7)

**Date**: 2026-11-07 | **Spec**: [spec.md](./spec.md)

Grounded in the actual repo (`apps/api/src/routes/*`, `packages/auth/src/*`, `packages/db/src/schema-content-types.ts`, `apps/admin/src/*`) post-foundation-commit `967a773`. Where the spec and the API disagree, the API wins and the UI adapts or discloses.

## R-07-01 — Registry mutation routes exist and are permission-gated (verified 2026-11-07)

- **Decision**: Build the UI on the routes as they stand after `967a773` — no further API changes needed for US1–US3. Verified inventory:
  - `POST /api/v1/content-types` — gate `content-type.create` — 201 row; 400 on duplicate name/slug (`unique` constraints) or slug-check violation.
  - `GET /api/v1/content-types` — read-open — `{ data }` list (no `fields` per row).
  - `GET /api/v1/content-types/:id` — read-open — `{ ...type, fields }`.
  - `PUT /api/v1/content-types/:id` — gate `content-type.update` — returns `{ ...ct, fields }` (fixed in `967a773` to match `GET`); 404 unknown id. Accepts any subset of `{ name, displayName, description, isLocalized, hasDraftPublish }` — passed straight to the service spread.
  - `DELETE /api/v1/content-types/:id[?force=true]` — gate `content-type.delete` — 204; documents present ⇒ FK `restrict` rejects (see R-07-03).
  - `POST /api/v1/content-types/:id/fields` — gate `content-type.update` — 201 field; 422 reserved name / invalid type (`msg.includes("Reserved")` / `"Invalid field type"` branches), else 400.
  - `GET /api/v1/content-types/:id/fields` — read-open — `{ data }` ordered by `sortOrder`.
  - `PUT /api/v1/content-types/:id/fields/:fieldId` — gate `content-type.update` (**added in `967a773`**; was unguarded) — 200 field; 404 unknown.
  - `DELETE /api/v1/content-types/:id/fields/:fieldId` — gate `content-type.update` (**added in `967a773`**; was unguarded) — 204, deprecate-not-drop; 404 unknown.
  - `POST /api/v1/components` — gate `component.create` — 201 row (schema v1 created).
  - `PUT /api/v1/components/:id` — gate `component.update` — `{ ...comp, fields }` (fixed in `967a773`); 404 unknown.
  - `DELETE /api/v1/components/:id` — gate `component.delete` — 204; referenced ⇒ 409 `"Component is referenced by fields"`.
  - `POST /api/v1/components/:id/fields` — gate `component.update` — same 201/422/400 shapes as the type-field POST.
  - `GET /api/v1/components/:id/fields` — read-open — `{ data }`.
  - `PUT` / `DELETE /api/v1/components/:id/fields/:fieldId` — gate `component.update` (**new routes, added in `967a773`**; no Slice 3 contract coverage — recorded in contracts/builder-registry-endpoints.md as contract extensions).
  - `GET /api/v1/content-types/:id/versions` — read-open — schema version history (read-only; rollback UI out of scope).
- **Rationale**: The foundation commit closed exactly the two gaps found during spec-first grounding (unguarded field routes, missing component field endpoints) and aligned PUT responses with the typed client. No open API work blocks the UI.
- **Alternatives considered**: Adding `GET /users/:id/roles`-style permission discovery — not needed; R-04 progressive disclosure + `RouteGuard` already cover builder gating (US4).

## R-07-02 — `updateField` validates nothing; rename/type-change is a disclosed gap

- **Decision**: `packages/auth/src/fields.ts:updateField` spreads `data` directly into the update with **no** `isReservedFieldName` / `isValidFieldType` checks (unlike `createField`, which rejects both with 422). The UI therefore treats rename and type-change as constrained operations: (1) the edit form blocks reserved names client-side using the same blocklist (documented in the contract; server parity is a future API task, not this slice); (2) changing `fieldType` on an existing field requires an explicit confirmation step warning that existing document payloads keep old values (no migration — spec Out of Scope); (3) `name` renames warn likewise. The honest alternative — leaving rename fully open — risks silent schema/document divergence.
- **Rationale**: Client discloses and constrains where the server is permissive; matches the slice's no-API-changes charter while keeping the dangerous action visible. A server-side `updateField` validation parity task is recorded as a recommended Slice-8 API item in tasks.md (not implemented here).
- **Alternatives considered**: Fixing `updateField` server-side in this slice — rejected: service-layer change with validation-error contract implications; belongs in an API slice with its own tests.

## R-07-03 — Type delete: `force` is accepted and ignored; the FK is the real guard

- **Decision**: `DELETE /api/v1/content-types/:id?force=true` reaches `deleteContentType(id, _force)` — the parameter is prefixed unused and the function deletes unconditionally (`packages/auth/src/content-types.ts`). The actual protection when documents exist is the DB FK `documents.contentTypeId ON DELETE RESTRICT` (`packages/db/src/schema-documents.ts:24`), which rejects the delete at the database layer. The UI therefore: (1) offers **no force path** (no checkbox, no `?force=true`); (2) treats any non-204 delete response as a refusal and renders the server message with the type left in place; (3) confirms every delete explicitly since success is irreversible (no soft-delete on types — unlike `deleteField`'s deprecate behavior).
- **Rationale**: Offering a `force` affordance the server ignores would be dishonest UI. The FK behavior is verified by schema inspection; live refusal-path verification belongs in the quickstart gate (T-tasks).
- **Alternatives considered**: Implementing real `force` semantics (delete type + cascade documents) — rejected outright: destructive, needs its own spec, never implicit.

## R-07-04 — `activeSchemaVersion` is the mutation receipt

- **Decision**: `createField`/`updateField`/`deleteField` all call `bumpSchemaVersion` (type- or component-scoped), incrementing `activeSchemaVersion` and snapshotting `{ fields: [{ name, type }] }` into `schemaVersions`. Type/component **metadata** edits (`updateContentType`/`updateComponent`) do **not** bump. The UI re-reads the owner after every mutation (`getContentType`/`getComponent`, which include `fields`) and displays the new version next to the name — this is both the success confirmation and the concurrency signal (a version that moved under the user triggers the Slice-6 warn-and-revalidate pattern on next save).
- **Rationale**: Verified in `packages/auth/src/fields.ts:bumpSchemaVersion` + new integration tests (create 1→2, update 2→3). No extra endpoint needed; the existing detail GETs carry the pointer.
- **Alternatives considered**: Reading `/versions` after each mutation — heavier, same information; the detail GET is sufficient.

## R-07-05 — Builder UI placement: extend the existing content-types page

- **Decision**: Extend `apps/admin/src/app/content-types/page.tsx` in place (new builder components alongside `TypeDetail`/`ComponentDetail`/`FieldTable`) rather than a separate route tree. State continues in search params (`?type=<id>&action=new|edit-field|<fieldId>` style — plan finalizes the exact param vocabulary) so views stay deep-linkable under static export. New components: `TypeForm` (create/edit), `FieldForm` (create/edit, both owners), `ConfirmDelete` (type/component/field with the deprecation/refusal messaging), reorder controls on the field table rows. All behind the existing `RouteGuard`, with per-action permission checks via the `auth.tsx` `can()` helper (`content-type.create/update/delete`, `component.create/update/delete`).
- **Rationale**: The read views already own the list/detail layout, refresh logic, and error states the builder reuses (T027/T034 patterns). A parallel page would duplicate the registry loading + guard wiring. Keeps the change reviewable as one page + N new components.
- **Alternatives considered**: Separate `/builder/` route tree — rejected: duplicates list/detail/guard code; deep-link params already solve addressability.

## R-07-06 — Typed client foundation already landed (`967a773`)

- **Decision**: `apps/admin/src/lib/api-client.ts` already exports the full mutation surface (`createContentType`, `updateContentType`, `deleteContentType`, `createComponent`, `updateComponent`, `deleteComponent`, `createContentTypeField`, `createComponentField`, `updateField`, `updateComponentField`, `deleteContentTypeField`, `deleteComponentField`) with contract tests (16 tests in `apps/admin/tests/lib/api-client.test.ts`, mocked fetch). Builder tasks consume these as-is; no client changes expected except error-mapper additions if new coded shapes appear during quickstart validation.
- **Rationale**: Spec-first sequencing — the foundation commit exists precisely so this slice's tasks are UI-only (plus tests), mirroring Slice 6's client-first Phase 2.

## R-07-07 — Verify-live items for the tasks phase

1. Confirm 403 (not 401-shape) for a non-privileged session on each of the 8 gated mutation routes — guards were added by code inspection against the `requirePermission` pattern; live proof belongs in quickstart validation.
2. Confirm the exact refusal shape of type-delete-with-documents (expected: 500/FK message via unhandled rejection vs a coded error — the route has no try/catch on delete; quickstart must record what the UI actually receives so FR-105's "human message" mapping targets the real shape).
3. Confirm `PUT .../fields/:fieldId` ignores the `:id` segment (code shows `updateField(req.params.fieldId, ...)` — owner mismatch is not checked); UI must therefore always address the field under its true owner, and the spec records the ownership-check gap as a future API item.

## T115 — P-07 grep gate (run 2026-11-07, green)

Scope: `TypeForm.tsx`, `ComponentForm.tsx`, `FieldForm.tsx`, `ConfirmDelete.tsx`, `FieldTable.tsx`, `app/content-types/page.tsx`.

1. Per-type identifiers (`Post[A-Za-z]` / `Product…` / `Seo…` / `Article…` / `<TypeName>` / `*Form`-by-type): **no hits**.
2. Field-type universe: all literals live in the shared `FIELD_TYPES` map (`FieldForm.tsx:41-58`, 16 entries). Other hits are benign: `"text"` blank-draft default, `"relation"`/`"enumeration"` dispatch arms + `"relation"` JSON-fallback label, config labels (`"component"`, `"media"`, `"allowed"`), `"component"` target/owner-kind strings — no second literal universe.
3. Per-content-type-name switches (`=== "name"` / `case "…"`) generic dispatches only: `mode === "create"|"edit"` form labels, `target === "field"` delete copy, `fieldType` display dispatch — no branches on a concrete type/component name.
4. P-04 bonus sweep (no `@peggy/db|auth|storage|http`, `serverless-http`, `express` imports in the six files): **no hits**.

Gate passes; builder stays schema-driven.

## T116 — Static export verification (run 2026-11-07, green after one pre-existing fix)

Build: `NEXT_PUBLIC_API_URL=http://localhost:3000 next build` (env var is baked in at build time by `lib/auth.tsx:apiBase()` + `lib/api-client.ts`; the no-env first attempt failed prerender with `NEXT_PUBLIC_API_URL is not set` — expected per the Slice 6 quickstart convention, not a defect).

Pre-existing blocker fixed: `/settings`, `/users`, `/roles` stub pages used `RouteGuard` (which calls `useSearchParams()`) with no Suspense boundary, so prerender failed with `useSearchParams() should be wrapped in a suspense boundary`. Same established `Suspense fallback={<LoadingState />}` pattern as content-types/media/content pages; stub content untouched. Builder files needed no changes.

Export: 11/11 static pages, all routes 200 when served (`python3 -m http.server` over `out/`): `/`, `/content-types/`, `/login/`, `/media/`, `/content/`, `/settings/`, `/users/`, `/roles/`. Builder deep links (`/content-types/?type=x&action=new-type`) resolve 200 — query params are runtime-only under `output: 'export'`, served from the same `content-types/index.html`. No-server states: shell renders sidebar + `Suspense` loading fallback; error/empty states are runtime (fetch failure → `ErrorState`, empty registry → `EmptyState`), covered by unit tests since static HTML can't exercise fetch.

## T118 — Full gates (run 2026-11-08)

- `tsc --noEmit`: clean (exit 0).
- `vitest run`: 8 files, 89/89 tests pass.
- eslint: **not runnable — pre-existing env issue, unchanged by this slice.** `eslint.config.mjs` imports `typescript-eslint`, which is not installed in this checkout (`Cannot find package 'typescript-eslint'`); `next lint` fails the same way. Documented in the plan as deferred ("once the env issue is resolved").
- P-04 manual substitute: grep over `apps/admin/src/` for server-only imports (`@peggy/db|auth|storage|http`, `serverless-http`, `express`) — **no hits**; no `@peggy/*` imports exist in `apps/admin/src/` at all.

## Verify-Live Results (2026-11-08, API on :3000 + admin dev on :3001, DB `peggy_slice6`)

### Step 1 — boot + live route verification (R-07-07 answers)

1. **Author (zero permissions) on gated mutation routes → all 403 `{"error":"Forbidden"}`**: POST/PUT/DELETE type, POST/PUT/DELETE type-field, POST component. After granting an update-only role (read+update on `content-type`): field PUT → 200, POST type → 403, DELETE type → 403. All 8 routes (incl. component PUT/DELETE/field-PUT/field-DELETE) confirmed 403 without the permission. R-07-07 item 1 closed.
2. **Type-delete-with-documents shape**: `DELETE /content-types/:id` with a live document returns **409** `{"error":"Error: Failed query: delete from \"content_types\" ... $1\nparams: <id>"}` — a raw Drizzle FK error, not the assumed 500. **Deeper finding**: document DELETE is soft (`deleted_at` set, row + immutable `document_versions` retained), so the FK row persists and the type delete **still 409s even after deleting all documents**. Types with document history are permanently undeletable — matches R-07-03's "FK is the real guard" but stronger than spec'd ("refusal" implies a transient state; it is permanent). UI impact: none required — `deleteRefusal` renders the raw message in the ConfirmDelete refusal slot and the type stays listed, which is the specified behavior. FR-105 mapper needs no change (generic refusal path), but the 409-vs-500 assumption in research should be updated wherever it appears.
3. **Component field routes**: POST field → 201, version v1→v2; PUT field → 200, v2→v3; DELETE field → 204 but **row retained (deprecation, per spec)** with version bump (v3→v4 observed on the owner). Component delete while a type field references it via `componentConfig.componentId` → **409 `{"error":"Error: Component is referenced by fields"}`** — names the cause, not the specific field; UI renders it in the refusal slot (T113/T114 covered). After removing the referencing field (204, row deprecated but `componentConfig` still matches) the delete **still 409s** — same permanence semantics as documents: deprecation retains the reference. Component became deletable only after hard-removing the deprecated rows.
4. **Robustness gap (NOT this slice — record for Slice 8)**: `PUT /content-types/ct-x/fields/f-x` with a non-UUID `fieldId` throws an unhandled `invalid input syntax for type uuid` inside `updateField`, crashing the API process (EADDRINUSE on restart masked it; process died, port went dark). Same class as R-07-02 item (c): no `:id`/`:fieldId` validation. Recommend a follow-up API item: validate UUID params → 400, never 500/crash. UI is unaffected (it only addresses ids returned by the server).

### Step 2 — type lifecycle (SC-101 first half): PASS

Create `product` → v1; duplicate name → 400 raw Drizzle unique error (UI maps to inline name error per T104 — verified in unit tests); bad slug `Bad_Slug!` → 400; edit displayName + i18n → 200, **version stays v1**; delete → 204, subsequent GET → 404.

### Step 3 — field lifecycle (SC-101 second half): PASS

`title` + `subtitle` (localized) + `status` (enumeration with `{"options":["draft","review"]}`) → versions v1→v4; reserved `id` → **422 `Reserved field name: id`**; bad type → **422 `Invalid field type: nonsense`** (matches T109's client mapping); label edit, sortOrder swap via two PUTs, remove → 204 with row retained + version bump (v7→v8). Deprecation-not-drop confirmed live.

### Step 4 — components (SC-102): PASS

`SEO` v1 → add `metaTitle` → v2; reference from a type field → delete refused 409 with cause named; unreferenced delete → 204. Reference permanence caveat as in step 1.3.

### Step 5 — RBAC (SC-103): PASS (API level + unit-tested UI)

Zero-permission Author: all 8 mutation routes 403, read views intact. Update-only: 200 on field PUT, 403 on create/delete. Progressive-disclosure gating + 403-inline + 401-stash flows are T107/T108 unit-tested; live permission resolution goes through `myPermissions` (roles→permissions union; empty when no GET user-roles rows). **Env note**: this dev DB had zero `permissions` rows (fail-closed 403s) until seeded for this run; seeds removed afterwards.

### Step 6 — static export (SC-104): PASS (T116)

`next build` → 11/11 pages, `out/` served statically, all routes + builder deep links 200, Suspense loading fallbacks in HTML, error/empty states runtime-covered by tests.

### Residue

One scratch type `t117scratch` (+ soft-deleted doc + immutable versions) remains — undeletable by design (see finding 2). All test users, roles, permissions, and other scratch types/components removed.
