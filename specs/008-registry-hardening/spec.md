# Feature Specification: Registry Hardening (Slice 8)

**Feature Branch**: `008-registry-hardening`

**Created**: 2026-11-08

**Status**: Draft

**Input**: User description: "008-registry-hardening: API validation + ownership checks on registry routes — updateField parity, UUID params, owner scoping, force-param removal"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - API rejects invalid field updates with the same errors as create (Priority: P1)

Sofia (content architect) renames a field to a reserved name via `PUT .../fields/:fieldId` and gets the same 422 `Reserved field name` the create route returns; an invalid `fieldType` change gets 422 `Invalid field type`. No client workarounds needed — the server is the enforcer.

**Why this priority**: R-07-02 disclosed gap; the UI currently constrains what the server permits. Parity closes the hole for all API consumers.

**Independent Test**: Against the live API — PUT reserved name → 422 naming the name; PUT invalid type → 422 naming the type; valid PUT → 200 as before.

**Acceptance Scenarios**:

1. **Given** an existing field, **When** renaming to a reserved name (`id`, etc.), **Then** 422 with the reserved-name message and the field unchanged.
2. **Given** an existing field, **When** changing `fieldType` to an unknown type, **Then** 422 with the invalid-type message and the field unchanged.
3. **Given** a valid patch (label, sortOrder, etc.), **When** submitted, **Then** 200 with the updated field (no behavior change).

### User Story 2 - Malformed ids fail fast with 400, never crash (Priority: P1)

Anyone (including a fuzzer) hits `PUT/DELETE .../fields/not-a-uuid` and gets a 400, with the API process staying up. Same for type/component id params on the registry routes.

**Why this priority**: T117 live finding — a non-UUID `fieldId` killed the API process (unhandled uuid parse). Availability bug, small fix.

**Independent Test**: PUT/DELETE with `f-x` as any registry id param → 400; API still serving afterwards.

**Acceptance Scenarios**:

1. **Given** any registry mutation route, **When** an id param is not a UUID, **Then** 400 with a readable message and no 500/crash.
2. **Given** a well-formed but unknown UUID, **When** requested, **Then** the existing 404 path (no behavior change).

### User Story 3 - Field mutations are scoped to their owner (Priority: P2)

`PUT /content-types/A/fields/F` where F belongs to another owner returns 404 instead of mutating F. Same for component-scoped routes. Prevents cross-owner writes via crafted URLs.

**Why this priority**: R-07-07 item 3 disclosed gap; the UI always addresses the true owner, but direct calls can cross scopes.

**Independent Test**: Create two types with one field each; PUT type-A URL with type-B's field id → 404 and field B unchanged.

**Acceptance Scenarios**:

1. **Given** a field owned by type B, **When** addressed under type A's URL, **Then** 404 and no mutation.
2. **Given** a field owned by the URL's owner, **When** mutated, **Then** existing behavior (200/204 + version bump).

### User Story 4 - Type delete has no fake force option (Priority: P3)

The `?force` param is removed from the type-delete route and service signature. Deletes with documents keep failing with the FK 409; deletes without documents succeed. No caller can believe force works.

**Why this priority**: R-07-03 — the ignored param implies capability. Removal is honest and one line.

**Independent Test**: `DELETE /content-types/:id?force=true` behaves identically to without (param ignored at routing layer — unknown query params pass through; service signature has no force). Type with docs → 409; without → 204.

**Acceptance Scenarios**:

1. **Given** the service source, **When** inspected, **Then** no `_force` parameter exists.
2. **Given** a type with documents, **When** deleted with or without `?force`, **Then** 409 either way.

## Edge Cases

- Valid patches unaffected: label/sortOrder/validation/config updates return 200 as today (US1 AC3, US3 AC2 equivalents).
- Deprecation semantics unchanged: field DELETE still deprecates (row retained, version bumped) — Slice 8 does not alter deleteField's soft behavior.
- Type/component delete refusal shapes unchanged (409 FK / 409 referenced) — admin refusal-slot rendering unaffected.
- Unknown-UUID (well-formed) behavior unchanged: 404, not 400.

## Success Criteria

- **SC-801**: Reserved-name and invalid-type PUTs return the same 422 shapes as create; valid PUTs unaffected.
- **SC-802**: Non-UUID id params return 400 on all registry mutation routes; API stays up under malformed input.
- **SC-803**: Cross-owner field mutation attempts return 404 with no side effects.
- **SC-804**: No `force`/`_force` symbol remains in the type-delete path.

## Out of Scope

- Real force/cascade-delete semantics (destroying documents needs its own audit-spec slice).
- Permanence disclosure UI (docs-only, recorded in research).
- Admin changes (no new error shapes introduced — 422/400/404 already mapped by the client).
