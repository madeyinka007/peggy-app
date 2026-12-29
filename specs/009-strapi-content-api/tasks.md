# Tasks: Strapi-Compatible Content API — Query Engine & Routes (Slice 9)

**Input**: Design documents from `specs/009-strapi-content-api/` (spec.md, plan.md, research.md, data-model.md, contracts/content-api.md, quickstart.md)

**Tests**: Required. The spec makes tests a deliverable (US6, FR-028, SC-901, SC-904–SC-907), and the constitution requires ≥ 80% branch coverage on the filter compiler. Within each story, tests come first and must fail before the implementation lands.

**Numbering**: T9xx, following the slice convention (slice 8 used T8xx).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1–US6 from spec.md

## Layer map (plan.md)

- **Domain, pure**: `packages/domain/src/content-query/*`, with tests in `packages/domain/tests/content-query/*`
- **SQL and service**: `packages/auth/src/content-query-sql.ts` and `packages/auth/src/content-api.ts`
- **HTTP**: `apps/api/src/routes/content-api.ts`, mounted at `/api/v1/public` in `apps/api/src/server.ts` and `apps/api/src/lambda.ts`

---

## Phase 1: Setup (shared infrastructure)

**Purpose**: make tests runnable, add dependencies and config. Nothing here changes runtime behavior.

- [ ] T901 Add vitest + `@vitest/coverage-v8` devDependencies and `"test": "vitest run --coverage"` to `packages/domain/package.json`; create `packages/domain/vitest.config.ts` with coverage `include: ["src/content-query/**"]` and `thresholds: { branches: 80 }` (constitution VII)
- [ ] T902 [P] Replace the `"test": "echo \"no tests yet\""` script in `packages/auth/package.json` with `"test:unit": "vitest run --exclude '**/*.integration.test.ts' --exclude '**/*draft-leak*.test.ts'"`, `"test:integration": "vitest run"` and `"test": "pnpm test:integration"` (research R-12)
- [ ] T903 [P] Add root script `db:test:setup` in `package.json`, backed by `scripts/db-test-setup.sh`: run `CREATE DATABASE peggy_test` if missing (via `docker compose -f docker-compose.dev.yml exec -T db psql -U peggy`), then `DATABASE_URL=postgres://peggy:peggy@localhost:5432/peggy_test pnpm --filter @peggy/db migrate`. Make it idempotent.
- [ ] T904 [P] Add `qs@6.13.0` as a dependency and `@types/qs` as a devDependency in `apps/api/package.json`, then run `pnpm install` (research R-01)
- [ ] T905 [P] Add `CONTENT_API_MAX_PAGE_SIZE` (integer 1–1000, default 100) to the config schema in `packages/config/src/`, and document it in `.env.example` (research R-08)
- [ ] T906 Replace `echo "integration tests pending"` in the `integration` job of `.github/workflows/ci.yml` (and its sample copy `ci/ci.yml`) with steps that create `peggy_test` on the postgres service, run `pnpm --filter @peggy/db migrate` with `DATABASE_URL=postgres://peggy:peggy@localhost:5432/peggy_test`, then `pnpm --filter @peggy/auth test:integration`. Depends on T902.
- [ ] T907 Run `pnpm db:test:setup` and `pnpm --filter @peggy/auth test:integration` locally. Confirm the existing suites (draft-leak included) execute instead of failing on a missing database, and record the pass/fail baseline in `specs/009-strapi-content-api/research.md` under a new "Baseline" heading. Fixing pre-existing failures is out of scope; just list them.

**Checkpoint**: `pnpm test` runs real suites in the domain and auth packages.

---

## Phase 2: Foundational (blocks every user story)

**Purpose**: the domain types, SQL helpers, service skeleton and routing that every story extends.

- [ ] T908 Create migration `packages/db/drizzle/0008_content_query_fns.sql` with `peggy_try_timestamptz(text) RETURNS timestamptz` and `peggy_try_time(text) RETURNS time`. Both are `LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE` and return NULL on cast failure via `EXCEPTION WHEN others THEN RETURN NULL`. Register it in `packages/db/drizzle/meta/_journal.json` and apply it to the dev and test databases (data-model.md, "Migration 0008")
- [ ] T909 [P] Define the domain types in `packages/domain/src/content-query/types.ts` exactly as in data-model.md:
  - `SchemaDescriptor`, with `limits: { maxPageSize; maxDepth: 5; maxConditions: 50; maxSortKeys: 5; maxInValues: 100 }` and `locales: { codes; default }`
  - `ContentQuery`, `FilterNode` (`and`/`or`/`not`/`leaf`), `FieldRef` (`content` | `system`) and `SortKey`
  - `ValidationIssue { path: string[]; message }`
  - `ContentApiError { status: 400|404|500; name: "ValidationError"|"NotFoundError"|"InternalServerError"; message; details: { errors?: ValidationIssue[] } }`, with a `ContentApiError` class and helpers `validationError(issues)` and `notFound(message)`
- [ ] T910 [P] Define the system-field table in `packages/domain/src/content-query/system-fields.ts`:
  - `id` (uuid), `documentId` (uuid), `createdAt`, `updatedAt` and `publishedAt` (datetime), `locale` (text), per research R-06
  - each entry flags whether it's filterable, sortable and selectable
  - `id` is selectable only, and always included
- [ ] T911 Create `packages/domain/src/content-query/index.ts`, exporting the types, system fields and (stubbed) `parseContentQuery(raw: unknown, schema: SchemaDescriptor, opts: { route: "list" | "detail" }): ContentQuery`, which throws `ContentApiError`. Export it from `packages/domain/src/index.ts`, and add `@peggy/domain` as a dependency of `packages/auth` and `apps/api`.
- [ ] T912 Create a service skeleton in `packages/auth/src/content-api.ts`:
  - `initContentApi(db)` stores the injected Drizzle db; no `getDb()` (research R-03)
  - `resolveSchema(slug)` loads the content type by `collectionSlug`, its non-deprecated fields from the active schema, and the active locales, and returns `SchemaDescriptor | null`
  - `toItem(row, fields?)` maps a joined row to the flat item `{ id, documentId, ...data, createdAt, updatedAt, publishedAt, locale }`, dropping `data` keys that aren't in the schema (data-model.md, "Row → item mapping")
  - export it from `packages/auth/src/index.ts`
- [ ] T913 Create the published-rows base query in `packages/auth/src/content-query-sql.ts`: `publishedBase(db, contentTypeId, locale)` joins `documents` ⋈ `document_locales` (`published_version_id IS NOT NULL`, `locale = $locale`) ⋈ `document_versions` (published version) with `documents.deleted_at IS NULL`. Every list, detail and single query MUST build on it (FR-024).
- [ ] T914 Create the router `apps/api/src/routes/content-api.ts`:
  - parse the raw query string from `req.originalUrl` with `qs.parse(raw, { depth: 10, arrayLimit: 100, parameterLimit: 1000, allowPrototypes: false })` and never read `req.query` (research R-01)
  - add the Strapi error middleware: a `ContentApiError` becomes `{ data: null, error: { status, name, message, details } }`; anything else is logged with the request id and returned as a 500 `{ data: null, error: { status: 500, name: "InternalServerError", message: "Internal Server Error", details: {} } }` (FR-026, FR-027)
  - an unknown slug returns 404 `NotFoundError`
  - the router MUST NOT import `@peggy/db` (P-01)
- [ ] T915 Wire up the router. Call `initContentApi(db.db)` and mount `contentApiRouter` at `/api/v1/public` in both `apps/api/src/server.ts` and `apps/api/src/lambda.ts`. Remove `publicDocumentsRouter` and both public handlers, including the slug-lookup route, from `apps/api/src/routes/documents.ts` (FR-025), and remove the public-path auth bypass in that router's middleware.
- [ ] T916 Delete `packages/auth/src/query-engine.ts` and its exports. Retarget `packages/auth/src/documents-draft-leak.test.ts` and `packages/auth/src/documents-status.smoke.ts` to the new service's list function, stubbed until US1. The draft-only → 0 rows and published → 1 row assertions stay.

**Checkpoint**: the API boots, `/api/v1/public/:slug` routes through the new router, and the domain and auth packages type-check.

---

## Phase 3: User Story 1 — Strapi-style filters (P1) 🎯 MVP part 1

**Goal**: all 21 operators plus `$and`/`$or`/`$not`, compared by field type, returned as flat published items (FR-003, FR-005–FR-012, FR-023, FR-024).

**Independent test**: seeded documents with text, number, boolean and date values. One request per operator plus nested logic, checked against the expected `documentId` sets. Drafts never appear.

### Tests (write first, must fail)

- [ ] T917 [P] [US1] Unit tests in `packages/domain/tests/content-query/operators.test.ts`: one case per operator × allowed type showing the coerced `TypedValue`, and one rejection per disallowed type (`$gt` on boolean, `$contains` on number, any operator on relation/media/component/dynamiczone/json → 400 "not filterable")
- [ ] T918 [P] [US1] Unit tests in `packages/domain/tests/content-query/parse-filters.test.ts`:
  - a bare value means `$eq`; a bare array means `$in`
  - nested `$and`/`$or`/`$not`
  - depth 6 → 400; 51 conditions → 400; `$in` with 101 values → 400
  - `$in: []` and `$notIn: []` are kept as nodes, not dropped
  - system-field filters (`documentId` must be a UUID)
  - each `ValidationIssue.path` points at the offending key
- [ ] T919 [P] [US1] Integration tests in `packages/auth/src/content-api.filters.integration.test.ts`. Seed a type with `title` (text), `views` (number), `featured` (boolean), `releasedOn` (date) and `slug` (uid), with 6+ published documents and 2 draft-only ones. Assert:
  - each of the 21 operators
  - `views $gt 9` matches 10 but not 9 (numeric)
  - `$between` is inclusive on dates
  - `$contains "100%"` matches literally; `$contains` is case-sensitive and `$containsi` isn't
  - `$ne` matches documents where the field is missing
  - `$not` inverts correctly with nulls present
  - filters on `createdAt`/`publishedAt`/`documentId`
  - drafts never returned under any filter (SC-901)

### Implementation

- [ ] T920 [P] [US1] Implement the operator table in `packages/domain/src/content-query/operators.ts`. Per operator: allowed registry types, arity (scalar, array, exactly-2 array, boolean), and a coercion per type:
  - number: finite `Number`, else 400
  - boolean: `true|false|1|0`
  - date/datetime/time: valid ISO string, else 400
  - text-like: string

  Operator semantics follow research R-05.
- [ ] T921 [US1] Implement `parseFilters` in `packages/domain/src/content-query/parse-filters.ts`. It turns the qs-parsed `filters` object into a `FilterNode` tree, resolves each key as a content field, system field or operator, else returns 400 with a path (FR-003), and enforces `maxDepth: 5`, `maxConditions: 50` and `maxInValues: 100` (FR-004). Depends on T920.
- [ ] T922 [US1] Implement the filter SQL emitter in `packages/auth/src/content-query-sql.ts`:
  - typed extracts per research R-04, with the field name always a bound parameter: number and boolean guarded by `jsonb_typeof`; dates via `peggy_try_timestamptz`/`peggy_try_time`; text via `->>`
  - LIKE patterns with `\`, `%` and `_` escaped and `ESCAPE '\'`
  - `$ne`/`$nei` as `IS DISTINCT FROM`; `$null` as the key absent or JSON null
  - each leaf wrapped in `COALESCE(pred, false)`
  - `$in: []` → `FALSE`, `$notIn: []` → `TRUE`
  - system fields mapped to their columns
- [ ] T923 [US1] Implement the service's `list(slug, query)` in `packages/auth/src/content-api.ts`: `publishedBase` plus the filter clause, a default page of 25 and `createdAt` order (until US3), mapped with `toItem`, returning `{ data, meta: { pagination: { page, pageSize, pageCount, total } } }`. Depends on T912, T913, T922.
- [ ] T924 [US1] Wire `GET /:slug` for collection types in `apps/api/src/routes/content-api.ts`: `resolveSchema`, then `parseContentQuery` (filters only for now), then `list`. Unblock the T916 draft-leak test. Run T917–T919 to green.

**Checkpoint**: Strapi filter queries return correct flat published items. The draft-leak gate passes.

---

## Phase 4: User Story 2 — Invalid queries fail loudly and safely (P1) 🎯 MVP part 2

**Goal**: every malformed query returns a 400 in the Strapi shape, every unexpected failure a generic 500, and no SQL leaks anywhere (FR-002, FR-009, FR-026, FR-027).

**Independent test**: a table of malformed requests, each asserted to be 400 with `error.name = "ValidationError"`, plus a scan of every error body for SQL or stack text.

### Tests

- [ ] T925 [P] [US2] Unit tests in `packages/domain/tests/content-query/parse-query.validation.test.ts`:
  - an unknown top-level parameter (`foo=bar`) → 400 naming `foo`
  - wrong value shapes: `$in` given a scalar, `$between` with 1 value, `$null: "maybe"`
  - type-mismatched values: `views $gt abc`, `releasedOn $eq not-a-date`
  - an unknown or inactive locale
- [ ] T926 [P] [US2] Integration tests in `apps/api/tests/content-api.errors.test.ts`, using supertest against the app from `createApp` with the service injected on `peggy_test`:
  - every request in quickstart.md §3 returns 400 with `{ data: null, error: { status: 400, name: "ValidationError", message, details.errors[] } }`
  - a forced service failure (stubbed to throw a Drizzle-style error that contains `select … params:`) returns exactly the generic 500 body
  - every error body fails `/select |params:|\.ts:\d+|at /i` (SC-904)

### Implementation

- [ ] T927 [US2] Implement the top-level parser in `packages/domain/src/content-query/parse-query.ts`. Allowed keys are exactly `filters`, `sort`, `pagination`, `fields`, `locale` and `populate`; anything else is a 400 (FR-002). It resolves `locale` against `schema.locales` (unknown or inactive → 400; omitted → default) and gathers every issue into one `validationError` rather than stopping at the first. Wire it into `parseContentQuery` in `index.ts`.
- [ ] T928 [US2] Make the router's error middleware in `apps/api/src/routes/content-api.ts` cover qs parse failures and `resolveSchema` errors. Log unknown errors server-side only, through the existing logger in `@peggy/http`, with the message and stack. Run T925–T926 to green.

**Checkpoint**: the audit's malformed queries return 400 or correct results, with zero 500s that leak SQL (SC-903, SC-904).

---

## Phase 5: User Story 3 — Strapi sorting and pagination (P1) 🎯 MVP part 3

**Goal**: sorting on several fields in typed order with a fixed tiebreaker, and page or offset pagination with Strapi's meta (FR-013–FR-018).

**Independent test**: 25 documents with ties. Walking every page in both modes returns each document exactly once (SC-905).

### Tests

- [ ] T929 [P] [US3] Unit tests in `packages/domain/tests/content-query/sort-pagination.test.ts`:
  - `sort` as a string, comma list, or array gives identical `SortKey[]`; direction is case-insensitive
  - unknown or non-sortable field → 400; 6 keys → 400; string and array together → 400
  - no sort → `createdAt:asc`
  - pagination: page/pageSize and start/limit; mixing the modes → 400
  - `page=0`, `pageSize=0`, `pageSize=abc`, `pageSize=maxPageSize+1` and `limit=-1` → 400
  - `withCount` accepts `true`/`false`/`"false"`
- [ ] T930 [P] [US3] Integration tests in `packages/auth/src/content-api.sort-page.integration.test.ts`. Seed 25 documents with duplicated `views` values. Assert:
  - `sort=views:desc,title:asc` matches the array form
  - numbers sort numerically (9 before 10 in asc)
  - NULLS LAST
  - walking every page with pageSize 10, and with start/limit 10, returns all 25 `documentId`s exactly once
  - meta shapes `{page,pageSize,pageCount,total}` and `{start,limit,total}`
  - `withCount=false` omits `total`/`pageCount`
  - `start` past the end gives empty `data` with the correct `total`

### Implementation

- [ ] T931 [US3] Implement sort and pagination parsing in `packages/domain/src/content-query/parse-sort.ts` and `parse-pagination.ts`, per research R-07 and R-08, with `maxSortKeys: 5` and `schema.limits.maxPageSize`. Wire both into `parse-query.ts`.
- [ ] T932 [US3] Extend `packages/auth/src/content-query-sql.ts` with `orderBy(sortKeys)` (typed extracts, `NULLS LAST`, then `documents.id ASC` as the tiebreaker) and `pageWindow(pagination)` (LIMIT/OFFSET from either mode).
- [ ] T933 [US3] Update `list` in `packages/auth/src/content-api.ts`: apply `orderBy` and `pageWindow`, skip the count query when `withCount=false`, and build page-mode or offset-mode meta (`pageCount = ceil(total/pageSize)`, or 0 when total is 0). Pass `maxPageSize` from config (T905) into `SchemaDescriptor.limits` in `resolveSchema`. Run T929–T930 to green.

**Checkpoint, MVP complete**: a frontend can filter, sort and page with Strapi syntax and get safe errors. Demo and review here (`/code-review`).

---

## Phase 6: User Story 4 — One document and single types (P2)

**Goal**: `GET /:slug/:documentId` for collections, and `GET /:slug` returning one object for single types (FR-021, FR-022, R-10).

**Independent test**: published, draft-only, deleted, unknown and non-UUID `documentId`s, plus a single type with and without published content.

- [ ] T934 [P] [US4] Integration tests in `apps/api/tests/content-api.routes.test.ts`:
  - a published `documentId` → 200 `{ data: item, meta: {} }`
  - draft-only, soft-deleted and unknown documents → identical 404 `NotFoundError` bodies
  - `not-a-uuid` → 400
  - `filters`/`sort`/`pagination` on the detail route → 400
  - single type → `data` is an object; with nothing published → 404; `/:singleSlug/:id` → 404
  - an old slug path such as `/category/finance` → 400 (non-UUID), proving the slug route is gone
- [ ] T935 [US4] Add `findOne(slug, documentId, query)` and `findSingle(slug, query)` to `packages/auth/src/content-api.ts`, both on `publishedBase`. `findSingle` takes the published document with the earliest `documents.created_at` in the locale (plan, "Complexity Tracking").
- [ ] T936 [US4] In `apps/api/src/routes/content-api.ts`, branch `GET /:slug` on `schema.kind` (collection → `list`; single → `findSingle`) and add `GET /:slug/:documentId`: UUID-check it (400), reject collection-only parameters on detail with `route: "detail"`, and return 404 for single types. Run T934 to green.

---

## Phase 7: User Story 5 — Field selection (P2)

**Goal**: `fields` limits each item to the named fields plus `id` and `documentId` (FR-020), and `populate` is accepted but not expanded (FR-019).

- [ ] T937 [P] [US5] Unit tests in `packages/domain/tests/content-query/fields-populate.test.ts`:
  - `fields=a,b` and `fields[0]=a&fields[1]=b` parse the same
  - unknown field → 400; relation/media/component/dynamiczone in `fields` → 400
  - system fields allowed
  - `populate` as `*`, a string, an array, or a nested object → `populateRequested: true`
  - malformed `populate` (e.g., a number at the top) → 400
- [ ] T938 [P] [US5] Integration tests in `apps/api/tests/content-api.fields.test.ts`:
  - `fields[0]=title` → items with exactly the keys `id`, `documentId`, `title`
  - `fields[0]=publishedAt` included
  - `populate=*` → 200 with `meta.notices[0]` equal to `"populate is not yet supported; relations and media are returned unexpanded"`, on list, detail and single routes
- [ ] T939 [US5] Implement `parseFields` and `parsePopulate` (shape-only) in `packages/domain/src/content-query/parse-fields.ts` and wire them into `parse-query.ts`. Apply the projection in `toItem` (`packages/auth/src/content-api.ts`) and add `meta.notices` in the service when `populateRequested`. Run T937–T938 to green.

---

## Phase 8: User Story 6 — Tests run in CI (P2)

**Goal**: the suites above run in CI and gate merges (FR-028, SC-906, SC-907). Phase 1 did the wiring; this phase proves it.

- [ ] T940 [US6] Confirm the domain coverage gate: `pnpm --filter @peggy/domain test` reports ≥ 80% branches on `src/content-query/**`. If it's short, add the missing branch cases to the existing test files. Lowering the threshold isn't an option.
- [ ] T941 [US6] Add `apps/api` tests to the CI `integration` job in `.github/workflows/ci.yml` and `ci/ci.yml`: `pnpm --filter @peggy/api test` against `peggy_test`. Add vitest/supertest devDependencies and a `test` script to `apps/api/package.json` if they're missing.
- [ ] T942 [US6] Push the branch and verify CI: the `integration` job runs the draft-leak suite (its name shows in the log) and the content-API suites, and the job fails when a draft-leak assertion is deliberately broken. Revert that break afterwards, and record the run URL in `research.md`, "Verify-live results". If GitHub Actions isn't available (T035 still open), record that and run the job's steps locally.

---

## Phase 9: Polish & cross-cutting

- [ ] T943 [P] Document the three routes in `apps/api/src/openapi.ts`: the query parameters (`filters` as a deepObject, `sort`, `pagination`, `fields`, `locale`, `populate`), the item schema (system fields + `additionalProperties`), the list/single envelopes, the page/offset meta and the error envelope. Remove the old slug-lookup entry (FR-029).
- [ ] T944 [P] Add the seed script `seed:content-api` in `packages/auth/package.json` (file `packages/auth/scripts/seed-content-api.ts`), which seeds the `qa-articles` and `qa-home` data from quickstart.md §2. Add the benchmark script `bench:content-api` (`packages/auth/scripts/bench-content-api.ts`), which seeds 1,000 published documents and times 50 list requests, printing p50/p95.
- [ ] T945 Run quickstart.md §2–§4 live against the dev API. Record the results, the p95 (SC-908 target < 300 ms) and any gaps in `research.md`, "Verify-live results". If p95 misses the target, record the plan for a GIN/expression index as a follow-up; don't add it here.
- [ ] T946 [P] Update `README.md` with a "Content API" section: base path, a Strapi-compatibility summary and the differences from contracts/content-api.md, plus `pnpm db:test:setup` in the dev commands.
- [ ] T947 Final gates: `pnpm typecheck`, `pnpm test`, the admin tests (unchanged, 90/90), and confirm `apps/api/src/routes/content-api.ts` has no `@peggy/db` import (P-01 grep). Then mark this slice's tasks complete in this file.

---

## Dependencies & execution order

- **Setup (T901–T907)**: T906 depends on T902; T907 depends on T902 and T903. Everything else can run in parallel.
- **Foundational (T908–T916)**: depends on Setup. T909 and T910 run in parallel; T911 needs both; T912 and T913 need T908 and T911; T914 needs T904 and T911; T915 needs T912 and T914; T916 needs T912.
- **US1 (T917–T924)**: depends on Foundational. This is the core every later story extends.
- **US2 (T925–T928)**: depends on US1's parser (T921), because it extends `parse-query.ts`.
- **US3 (T929–T933)**: depends on US1 (it extends `list` and the SQL emitter). It can run alongside US2 if `parse-query.ts` edits are coordinated.
- **US4 (T934–T936)**: depends on US2 (error shapes) and on T913.
- **US5 (T937–T939)**: depends on US2 (it extends `parse-query.ts`). It can run alongside US4.
- **US6 (T940–T942)**: depends on all story test suites existing.
- **Polish (T943–T947)**: after US1–US5. T943, T944 and T946 can run in parallel.

### Story completion order

`Setup → Foundational → US1 → US2 → US3 (MVP) → US4 ∥ US5 → US6 → Polish`

## Parallel examples

- **Setup**: T902, T903, T904 and T905 together (different files).
- **Foundational**: T909 (types) ∥ T910 (system fields); then T912 (service) ∥ T913 (base query) ∥ T914 (router).
- **US1 tests**: T917 ∥ T918 ∥ T919, then T920 alone (T921 depends on it).
- **US3 tests**: T929 ∥ T930.
- **US4 ∥ US5**: T934–T936 and T937–T939 in parallel, coordinating on `parse-query.ts` and `content-api.ts`.
- **Polish**: T943 ∥ T944 ∥ T946.

## Implementation strategy

1. **MVP = US1 + US2 + US3**, the three P1 stories. This fixes every audit defect (SC-903) and gives frontends Strapi-style filter, sort and paginate. Stop there, run `/code-review`, and demo.
2. **Increment 2 = US4 + US5**: detail and single-type routes, field selection and the populate placeholder.
3. **Increment 3 = US6 + Polish**: CI proof, OpenAPI, the benchmark and docs.
4. Each phase ends at a checkpoint where the full test suite is green. Commit per task or per small group with `feat(content-api): T9xx …`, as in earlier slices.
