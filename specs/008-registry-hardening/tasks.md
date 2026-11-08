# Tasks: Registry Hardening (Slice 8)

**Input**: Design documents in `/specs/008-registry-hardening/`

**Prerequisites**: plan.md, spec.md, research.md, quickstart.md

**Tests**: DB-backed integration tests in `packages/auth` (existing T057 pattern, `DATABASE_URL` required); no `apps/admin` changes.

**Organization**: Service first (validation + ownership are service-layer), then route wiring + UUID guard, then force removal; tests alongside each.

## Phase 1: Service validation (US1)

**Purpose**: updateField parity with createField

- [ ] T801 [US1] `updateField` reserved-name/type checks in `packages/auth/src/fields.ts` (validate only keys present in the patch; reuse exact `createField` 422 strings) + integration tests (reserved rename → 422, invalid type → 422, label-only patch → 200)

## Phase 2: Route guards (US2 + US3)

**Purpose**: Malformed ids fail fast; mutations stay in their owner's scope

- [ ] T802 [US2] UUID param guard on registry mutation routes in `apps/api/src/routes/content-types.ts` + `components.ts` (non-UUID `:id`/`:fieldId` → 400 `{"error": ...}` before service call; well-formed unknown → existing 404) + tests
- [ ] T803 [US3] Owner scoping for field mutations (`updateField`/`deleteField` accept owner, 404 on mismatch; wire `:id` through from both route files) + integration tests (cross-owner PUT → 404 unchanged; legit owner → 200/204 + bump)

## Phase 3: Force removal (US4)

**Purpose**: Remove the dishonest param

- [ ] T804 [US4] Drop `_force` from `deleteContentType` + `?force` passthrough in the route; test: with/without `?force` → identical 409/204 behavior; grep gate for remaining `force` symbols

## Phase 4: Polish

**Purpose**: Ship-readiness

- [ ] T805 Run full quickstart.md validation against a live API, record SC-801…SC-804 in research.md `## Verify-Live Results`
- [ ] T806 [P] Run full gates (`tsc`, package tests, repo typecheck)

---

## Dependencies & Execution Order

- T801 first (service validation is the base); T802+T803 after (route wiring builds on service signatures — T803 changes the same signatures T801 touches, so sequence them); T804 independent, anytime; T805 last (needs live API); T806 with T805.
- Commit after each task; update tasks.md checkboxes per task.
