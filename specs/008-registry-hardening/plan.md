# Plan: Registry Hardening (Slice 8)

## Summary

API-only hardening of the registry mutation surface in `packages/auth` (+ thin `apps/api` route wiring): `updateField` validation parity with `createField`, UUID param validation on registry mutation routes, owner-scoping of field mutations, and removal of the ignored `?force` param on type delete. No admin changes (no new error shapes — 422/400/404 already mapped).

## Technical Context

- **Language/Runtime**: TypeScript 5.6, Node.js 22, pnpm 9 workspaces
- **Packages touched**: `packages/auth` (service: `fields.ts`, `content-types.ts`), `apps/api` (routes: `content-types.ts`, `components.ts`)
- **Testing**: DB-backed integration tests in `packages/auth/src/*.integration.test.ts` (existing pattern: `pg.Client` on `DATABASE_URL`, TRUNCATE in `beforeEach`); run via the package's vitest. Route-level 400/404 assertions via supertest-style calls only if an existing harness exists — else service-level + manual curl gate in quickstart.
- **Constraints**: No admin changes; no new error shapes (reuse `Reserved field name:`, `Invalid field type:`, `Not found`); no migration (no schema change — ownership is a query predicate, UUID validation is in-code); destructive `force` semantics explicitly out of scope.

## Project Structure

### Documentation (this slice)

- `specs/008-registry-hardening/spec.md` — 4 user stories + SC-801…SC-804
- `specs/008-registry-hardening/plan.md` — this file
- `specs/008-registry-hardening/research.md` — grounding: exact code pointers, error-shape decisions
- `specs/008-registry-hardening/quickstart.md` — live validation steps (curl against local API)
- `specs/008-registry-hardening/tasks.md` — phased task list (T801…)

### Source Code (repo)

- `packages/auth/src/fields.ts` — `updateField`: add reserved-name + type checks; add `assertOwner(fieldId, owner)` helper; UUID guard
- `packages/auth/src/content-types.ts` — `deleteContentType`: drop `_force` param
- `apps/api/src/routes/content-types.ts` — pass owner id into field fns; drop `force` query passthrough; UUID 400s
- `apps/api/src/routes/components.ts` — same for component-scoped field routes
- `packages/auth/src/*.integration.test.ts` — new tests per story

## Design Decisions (for research.md to lock)

1. **Where does UUID validation live?** Options: (a) route-level middleware returning 400 before service call; (b) service-level throwing a coded error mapped by routes. Recommendation: (a) — malformed input should never reach drizzle; matches the crash mechanism (uuid parse inside the query builder).
2. **Owner-scope mechanism**: (a) change `updateField(id, data)` signature to accept owner (`contentTypeId`/`componentId`) and 404 on mismatch; (b) route pre-checks via `getField` then compares. Recommendation: (a) — single query path, no TOCTOU.
3. **422 message parity**: reuse the exact `createField` strings so the admin's existing mapper (name/type inline) applies without client changes.
4. **`force` removal**: delete `_force` param + any `?force` parsing in the route; unknown query params otherwise pass through Express untouched (no explicit rejection).

## Risks

- `updateField` is called by both route files with `(fieldId, body)` — signature change must update both + any other callers (grep first).
- Integration tests need a live Postgres (`DATABASE_URL`) — same as existing suite; CI provides it.
