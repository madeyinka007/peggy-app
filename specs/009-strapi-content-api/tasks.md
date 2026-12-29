# Tasks: Strapi-Compatible Content API — Query Engine & Routes (Slice 9)

**Input**: Design documents from `specs/009-strapi-content-api/` (spec.md, plan.md, research.md, data-model.md, contracts/content-api.md, quickstart.md)

**Tests**: Required. The spec makes tests a deliverable (US6, FR-028, SC-901, SC-902, SC-904 to SC-907, SC-909), and the constitution requires ≥ 80% branch coverage on the filter compiler. Within each story, tests come first and must fail before the implementation lands.

**Numbering**: T9xx, following the slice convention. Regenerated on 2026-12-29 after the `/speckit-analyze` remediation (C1, C2, I1, I2, U1, A1). Nothing had been implemented at that point.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1–US7 from spec.md

## Layer map (plan.md)

- **Domain, pure**: `packages/domain/src/content-query/*`, with tests in `packages/domain/tests/content-query/*`
- **SQL, service and token auth**: `packages/auth/src/content-query-sql.ts` and `packages/auth/src/content-api.ts`
- **HTTP**: `apps/api/src/routes/content-api.ts`, mounted at `/api/v1/public`; the rate limiter lives in `packages/http/src/app.ts`
- **Test commands**: `test` = unit suites with no DB (CI `test` job); `test:integration` = DB suites (CI `integration` job)

---

## Phase 1: Setup (shared infrastructure)

**Purpose**: make every package testable, and add dependencies and config. No runtime behavior changes.

- [X] T901 [P] Add vitest + `@vitest/coverage-v8` devDependencies and `"test": "vitest run --coverage"` to `packages/domain/package.json`; create `packages/domain/vitest.config.ts` with coverage `include: ["src/content-query/**"]` and `thresholds: { branches: 80 }` (constitution VII)
- [X] T902 [P] In `packages/auth/package.json`, replace `"test": "echo \"no tests yet\""` with:
  - `"test": "vitest run --exclude '**/*.integration.test.ts' --exclude '**/*draft-leak*.test.ts' --passWithNoTests"`, unit tests only, because CI's `test` job has no Postgres (research R-12)
  - `"test:integration": "vitest run"`

  `test` MUST NOT need a database.
- [X] T903 [P] Add the root script `db:test:setup` in `package.json`, backed by `scripts/db-test-setup.sh`. It is idempotent:
  - create `peggy_test` if missing, via `docker compose -f docker-compose.dev.yml exec -T db psql -U peggy -tc "SELECT 1 FROM pg_database WHERE datname='peggy_test'"`, then `CREATE DATABASE`
  - then run `DATABASE_URL=postgres://peggy:peggy@localhost:5432/peggy_test pnpm --filter @peggy/db migrate`
- [X] T904 [P] Add `qs@6.13.0` as a dependency and `@types/qs` as a devDependency in `apps/api/package.json` (research R-01)
- [X] T905 [P] Add `CONTENT_API_MAX_PAGE_SIZE` (integer 1–1000, default 100) to the config schema in `packages/config/src/`, and document it in `.env.example` (research R-08)
- [X] T906 [P] Set up HTTP tests in `apps/api` (fixes analysis I2):
  - add `vitest` and `supertest` + `@types/supertest` devDependencies
  - add scripts `"test": "vitest run --exclude 'tests/**/*.integration.test.ts' --passWithNoTests"` and `"test:integration": "vitest run"`
  - create `apps/api/vitest.config.ts` with the same env defaults as `packages/auth/vitest.config.ts` (`DATABASE_URL` → `peggy_test`, `fileParallelism: false`)
  - create `apps/api/tests/helpers/app.ts`, exporting `buildTestApp({ publicRateLimit })`: it builds the app via `createApp` with the content-API router, injects the `peggy_test` db, and sets `publicRateLimit` to 10,000/min by default so suites don't trip the limiter
- [X] T907 Run `pnpm install`. In `.github/workflows/ci.yml` and the sample copy `ci/ci.yml`, replace `echo "integration tests pending"` in the `integration` job with steps that:
  - create `peggy_test` on the postgres service (`PGPASSWORD=peggy psql -h localhost -U peggy -c 'CREATE DATABASE peggy_test'`)
  - run `pnpm --filter @peggy/db migrate` with `DATABASE_URL=postgres://peggy:peggy@localhost:5432/peggy_test`
  - run `pnpm --filter @peggy/auth test:integration` and `pnpm --filter @peggy/api test:integration` with the same `DATABASE_URL`

  Leave the `test` job unchanged: it keeps running `pnpm test` with no DB. Depends on T902 and T906.
- [X] T908 Run `pnpm test` (must pass without a database) and `pnpm db:test:setup && pnpm --filter @peggy/auth test:integration` locally. Record the baseline pass/fail list in `specs/009-strapi-content-api/research.md` under a new "Baseline" heading. Fixing pre-existing failures is out of scope; just list them.

**Checkpoint**: `pnpm test` runs real unit suites with no DB, and `test:integration` runs DB suites against `peggy_test`.

---

## Phase 2: Foundational (blocks every user story)

- [X] T909 Create migration `packages/db/drizzle/0008_content_query_fns.sql` with `peggy_try_timestamptz(text) RETURNS timestamptz` and `peggy_try_time(text) RETURNS time`. Both are `LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE` and return NULL on cast failure (`EXCEPTION WHEN others THEN RETURN NULL`). Add its entry to `packages/db/drizzle/meta/_journal.json` and copy `meta/0007_snapshot.json` to `meta/0008_snapshot.json` with a new id and `prevId` (no table changes). Apply it to the dev and test databases (data-model.md, "Migration 0008").
- [X] T910 [P] Define the domain types in `packages/domain/src/content-query/types.ts` exactly as in data-model.md:
  - `SchemaDescriptor`, with `limits: { maxPageSize; maxDepth: 5; maxConditions: 50; maxSortKeys: 5; maxInValues: 100 }` and `locales: { codes; default }`
  - `ContentQuery`, `FilterNode` (`and`/`or`/`not`/`leaf`), `FieldRef` (`content` | `system`) and `SortKey`
  - `ValidationIssue { path: string[]; message }`
  - `ContentApiError` with `status: 400|401|403|404|429|500` and `name: "ValidationError"|"UnauthorizedError"|"ForbiddenError"|"NotFoundError"|"RateLimitError"|"InternalServerError"`, as a class with helpers `validationError(issues)`, `unauthorized()` (fixed message `"Missing or invalid API token"`), `forbidden(message)` and `notFound(message)`
- [X] T911 [P] Define the system-field table in `packages/domain/src/content-query/system-fields.ts`:
  - `id` (uuid), `documentId` (uuid), `createdAt`, `updatedAt` and `publishedAt` (datetime), `locale` (text), per research R-06
  - each entry flags filterable, sortable and selectable
  - `id` is selectable only and always included; `documentId` filters accept only `$eq`, `$ne`, `$in`, `$notIn` and `$null`
- [X] T912 Create `packages/domain/src/content-query/index.ts`, exporting the types, system fields and a stubbed `parseContentQuery(raw: unknown, schema: SchemaDescriptor, opts: { route: "list" | "detail" }): ContentQuery` that throws `ContentApiError`. Export it from `packages/domain/src/index.ts`, and add `@peggy/domain` as a dependency of `packages/auth` and `apps/api`.
- [X] T913 Create a service skeleton in `packages/auth/src/content-api.ts`:
  - `initContentApi(db)` stores the injected Drizzle db and never uses `getDb()` (research R-03)
  - `resolveSchema(slug)` loads the content type by `collectionSlug`, **every** `content_fields` row of that type (the "active schema", per spec Edge Cases and data-model.md), and the active locales, and returns `SchemaDescriptor | null`
  - `toItem(row, fields?)` maps a joined row to `{ id, documentId, ...data, createdAt, updatedAt, publishedAt, locale }`, dropping `data` keys with no matching field row
  - export it from `packages/auth/src/index.ts`
- [X] T914 [P] Create the published-rows base query in `packages/auth/src/content-query-sql.ts`: `publishedBase(db, contentTypeId, locale)` joins `documents` ⋈ `document_locales` (`published_version_id IS NOT NULL`, `locale = $locale`) ⋈ `document_versions` (published version) with `documents.deleted_at IS NULL`. Every list, detail and single query MUST build on it (FR-024).
- [X] T915 Create the router `apps/api/src/routes/content-api.ts`:
  - placeholder token middleware that rejects everything with 401 until US7 implements it (fail closed)
  - parse the raw query string from `req.originalUrl` with `qs.parse(raw, { depth: 10, arrayLimit: 100, parameterLimit: 1000, allowPrototypes: false })` and never read `req.query` (research R-01)
  - Strapi error middleware: a `ContentApiError` becomes `{ data: null, error: { status, name, message, details } }`; anything else is logged server-side with the request id, message and stack, and returned as a 500 `{ data: null, error: { status: 500, name: "InternalServerError", message: "Internal Server Error", details: {} } }` (FR-026, FR-027)
  - an unknown slug returns 404 `NotFoundError`
  - MUST NOT import `@peggy/db` (P-01)
- [X] T916 Wire up the router. Call `initContentApi(db.db)` and mount `contentApiRouter` at `/api/v1/public` in both `apps/api/src/server.ts` and `apps/api/src/lambda.ts`. Remove `publicDocumentsRouter` and both public handlers, including slug lookup, from `apps/api/src/routes/documents.ts` (FR-025), and remove that router's `/public/` auth bypass.
- [X] T917 Delete `packages/auth/src/query-engine.ts` and its exports. Retarget `packages/auth/src/documents-draft-leak.test.ts` and `packages/auth/src/documents-status.smoke.ts` to the new service's list function, stubbed until US1. The draft-only → 0 rows and published → 1 row assertions stay.

**Checkpoint**: the API boots, `/api/v1/public/*` goes through the new router and returns 401 for every request (fail closed), and everything type-checks.

---

## Phase 3: User Story 7 — Token-gated, rate-limited access (P1) 🎯 MVP part 1

**Goal**: every content-API request needs a valid `pk_`/`sk_` token with `content:read`, and each IP gets 100 requests/min, checked before the token (FR-030 to FR-033; constitution §VI; research R-14, R-15).

**Independent test**: the missing, malformed, unknown, revoked, deactivated-owner, wrong-scope and valid token cases, plus the 101st request in a minute (SC-909).

This phase comes first because every later story's HTTP tests depend on the gate.

### Tests (write first, must fail)

- [X] T918 [P] [US7] Integration tests in `packages/auth/src/content-api.auth.integration.test.ts` for `authenticateContentRequest(header)`:
  - missing header, `Token x`, `Bearer nope`, a well-formed unknown token, a revoked token and a token whose owner has `is_active=false` → one identical `UnauthorizedError`
  - a valid token with `scopes=[]` → `ForbiddenError`
  - valid `pk_` and `sk_` tokens with `content:read` → principal `{ tokenId, userId, prefix, scopes }`
  - `last_used_at` is updated after success
- [X] T919 [P] [US7] HTTP tests in `apps/api/tests/content-api.access.integration.test.ts`, using `buildTestApp`:
  - each case above returns 401/403/200 with the Strapi envelope, and the 401 body is byte-identical across all 401 cases
  - a session cookie alone → 401
  - with `buildTestApp({ publicRateLimit: { limit: 3, windowMs: 60000 } })`, the 4th request is 429 `RateLimitError` with a `Retry-After` header, including when the request has no token (limit checked first)
- [X] T920 [P] [US7] Add a test helper `apps/api/tests/helpers/token.ts`, `createTestToken({ scopes = ["content:read"], prefix = "pk_" })`, which seeds a user and a token through the existing `createToken` in `packages/auth/src/tokens.ts` against `peggy_test` and returns the plaintext. Every later HTTP test uses it.

### Implementation

- [X] T921 [US7] Implement `authenticateContentRequest(authorization?: string)` in `packages/auth/src/content-api.ts`, per research R-14:
  - header must match `^Bearer (pk_|sk_)[0-9a-f]{64}$`
  - one query on the injected db joins `api_tokens` and `user` on `hashed_token = sha256(token)` (reuse `hashToken` from `tokens.ts`), with `revoked_at IS NULL` and `user.is_active = true`; no row → `unauthorized()`
  - `content:read` ∉ `scopes` → `forbidden("Token lacks content:read scope")`
  - fire-and-forget `UPDATE api_tokens SET last_used_at = now()`, logged on failure
  - returns a `ContentApiPrincipal`
- [X] T922 [US7] Replace the placeholder middleware in `apps/api/src/routes/content-api.ts` with one that calls `authenticateContentRequest(req.headers.authorization)` before query parsing and stores the principal on `res.locals`. Session cookies are never consulted.
- [X] T923 [US7] Add the public limiter in `packages/http/src/app.ts`:
  - new `CreateAppOptions.publicRateLimit?: { limit: number; windowMs: number }`, default `{ limit: 100, windowMs: 60_000 }` (constitution `lambda` preset)
  - `app.use("/api/v1/public", …)`, registered before routes, keyed `public:<ip>`, through the existing `checkRateLimit(store, …)` (Postgres counters, never memory)
  - over the limit: 429 `{ data: null, error: { status: 429, name: "RateLimitError", message: "Too many requests", details: {} } }` with `Retry-After` set to the seconds left in the window
  - store errors fail open and are logged, as with the auth limiter

  Leave `server.ts` and `lambda.ts` on the default. Run T918–T919 to green.

**Checkpoint**: the public API is closed to everyone without a `content:read` token and throttled per IP. Constitution §VI is satisfied.

---

## Phase 4: User Story 1 — Strapi-style filters (P1) 🎯 MVP part 2

**Goal**: all 21 operators plus `$and`/`$or`/`$not`, compared by field type, returned as flat published items (FR-003, FR-005 to FR-012, FR-023, FR-024).

**Independent test**: seeded documents with text, number, boolean and date values. One request per operator plus nested logic, checked against the expected `documentId` sets. Drafts never appear.

### Tests (write first, must fail)

- [X] T924 [P] [US1] Unit tests in `packages/domain/tests/content-query/operators.test.ts`: one case per operator × allowed type showing the coerced `TypedValue`, and one rejection per disallowed type (`$gt` on boolean, `$contains` on number, any operator on relation/media/component/dynamiczone/json → 400 "not filterable")
- [X] T925 [P] [US1] Unit tests in `packages/domain/tests/content-query/parse-filters.test.ts`:
  - a bare value means `$eq`; a bare array means `$in`
  - nested `$and`/`$or`/`$not`
  - depth 6 → 400; 51 conditions → 400; `$in` with 101 values → 400
  - `$in: []` and `$notIn: []` are kept as nodes, not dropped
  - `documentId` must be a UUID and allows only its five operators
  - a key with no field row → 400
  - each `ValidationIssue.path` points at the offending key
- [X] T926 [P] [US1] Integration tests in `packages/auth/src/content-api.filters.integration.test.ts`. Seed a type with `title` (text), `views` (number), `featured` (boolean), `releasedOn` (date) and `slug` (uid), with 6+ published documents, 2 draft-only ones, and one published document holding a stray `data` key with no field row. Assert:
  - each of the 21 operators
  - `views $gt 9` matches 10 but not 9 (numeric)
  - `$between` is inclusive on dates
  - `$contains "100%"` matches literally; `$contains` is case-sensitive and `$containsi` isn't
  - `$ne` matches documents where the field is missing (the FR-005 difference); `$not` includes missing-value documents
  - filters on `createdAt`/`publishedAt`/`documentId`
  - the stray key is omitted from items
  - drafts never returned under any filter (SC-901)

### Implementation

- [X] T927 [P] [US1] Implement the operator table in `packages/domain/src/content-query/operators.ts`. Per operator: allowed registry types, arity (scalar, array, exactly-2 array, boolean), and coercion per type:
  - number: finite `Number`, else 400
  - boolean: `true|false|1|0`
  - date/datetime/time: valid ISO string, else 400
  - text-like: string

  Semantics follow research R-05 and FR-005, including the `$ne` and `$not` differences.
- [X] T928 [US1] Implement `parseFilters` in `packages/domain/src/content-query/parse-filters.ts`. It turns the qs-parsed `filters` object into a `FilterNode`, resolves each key as a content field, system field or operator, else returns 400 with a path (FR-003), and enforces `maxDepth: 5`, `maxConditions: 50` and `maxInValues: 100` (FR-004). Depends on T927.
- [X] T929 [US1] Implement the filter emitter in `packages/auth/src/content-query-sql.ts`:
  - typed extracts per research R-04, with the field name a bound parameter: number and boolean guarded by `jsonb_typeof`; dates via `peggy_try_timestamptz`/`peggy_try_time`; text via `->>`
  - escaped LIKE with `ESCAPE '\'`
  - `$ne`/`$nei` as `IS DISTINCT FROM`; `$null` as the key absent or JSON null
  - leaves wrapped in `COALESCE(pred, false)`
  - `$in: []` → `FALSE`, `$notIn: []` → `TRUE`
  - system fields mapped to their columns
- [X] T930 [US1] Implement `list(slug, query)` in `packages/auth/src/content-api.ts`: `publishedBase` plus the filter clause, a default page of 25 and `createdAt` order (until US3), mapped with `toItem`, returning `{ data, meta: { pagination: { page, pageSize, pageCount, total } } }`. Depends on T913, T914, T929.
- [X] T931 [US1] Wire `GET /:slug` for collection types in `apps/api/src/routes/content-api.ts`: `resolveSchema`, then `parseContentQuery` (filters only for now), then `list`. Unblock the T917 draft-leak test. Run T924–T926 to green.

**Checkpoint**: token holders get correct, flat, published-only results for Strapi filter queries.

---

## Phase 5: User Story 2 — Invalid queries fail loudly and safely (P1) 🎯 MVP part 3

**Goal**: every malformed query returns a 400 in the Strapi shape, unexpected failures a generic 500, and no SQL leaks anywhere (FR-002, FR-009, FR-026, FR-027).

### Tests

- [X] T932 [P] [US2] Unit tests in `packages/domain/tests/content-query/parse-query.validation.test.ts`:
  - an unknown top-level parameter (`foo=bar`) → 400 naming `foo`
  - wrong value shapes: `$in` given a scalar, `$between` with 1 value, `$null: "maybe"`
  - type mismatches: `views $gt abc`, `releasedOn $eq not-a-date`
  - an unknown or inactive locale
  - several issues reported together in one error
- [X] T933 [P] [US2] HTTP tests in `apps/api/tests/content-api.errors.integration.test.ts`, with a valid token from `createTestToken`:
  - every request in quickstart.md §3 → 400 `{ data: null, error: { status: 400, name: "ValidationError", message, details.errors[] } }`
  - a service stubbed to throw an error containing `select … params:` → exactly the generic 500 body
  - every error body (including 401/403/404/429) fails `/select |params:|\.ts:\d+|at /i` (SC-904)

### Implementation

- [X] T934 [US2] Implement the top-level parser in `packages/domain/src/content-query/parse-query.ts`. Allowed keys are exactly `filters`, `sort`, `pagination`, `fields`, `locale` and `populate`; anything else is a 400 (FR-002). It resolves `locale` against `schema.locales` (unknown or inactive → 400; omitted → default), collects every issue into one `validationError`, and is wired into `parseContentQuery` in `index.ts`.
- [X] T935 [US2] Extend the router's error middleware in `apps/api/src/routes/content-api.ts` to cover qs parse failures and `resolveSchema` errors, logging unknown errors through the `@peggy/http` logger only. Run T932–T933 to green.

---

## Phase 6: User Story 3 — Strapi sorting and pagination (P1) 🎯 MVP part 4

**Goal**: typed multi-field sorting with a fixed tiebreaker, and page or offset pagination with Strapi's meta (FR-013 to FR-018).

### Tests

- [X] T936 [P] [US3] Unit tests in `packages/domain/tests/content-query/sort-pagination.test.ts`:
  - `sort` as a string, comma list or array parses the same; direction is case-insensitive
  - unknown field, or any of relation/media/component/dynamiczone/json/richtext/markdown → 400
  - 6 keys → 400; string and array together → 400; no sort → `createdAt:asc`
  - page mode and offset mode work; mixing them → 400
  - only `start` → `limit=25`; only `limit` → `start=0`; only `page` → `pageSize=25` (FR-016 defaults)
  - `page=0`, `pageSize=0`, `pageSize=abc`, `pageSize=maxPageSize+1` and `limit=-1` → 400
  - `withCount` accepts `true`/`false`/`"false"`
- [X] T937 [P] [US3] Integration tests in `packages/auth/src/content-api.sort-page.integration.test.ts`. Seed 25 documents with duplicated `views` values. Assert:
  - `sort=views:desc,title:asc` matches the array form; numbers sort numerically; missing values last in both directions
  - walking every page (pageSize 10, and start/limit 10) returns all 25 `documentId`s exactly once (SC-905)
  - meta shapes `{page,pageSize,pageCount,total}` and `{start,limit,total}`
  - `withCount=false` omits `total`/`pageCount`
  - `start` past the end gives empty `data` with the correct `total`

### Implementation

- [X] T938 [US3] Implement `packages/domain/src/content-query/parse-sort.ts` and `parse-pagination.ts`, per research R-07 and R-08 and FR-014/FR-016 (unsortable types, defaults, `maxSortKeys: 5`, `schema.limits.maxPageSize`), and wire them into `parse-query.ts`.
- [X] T939 [US3] Extend `packages/auth/src/content-query-sql.ts` with `orderBy(sortKeys)` (typed extracts, `NULLS LAST`, then `documents.id ASC`) and `pageWindow(pagination)`.
- [X] T940 [US3] Update `list` in `packages/auth/src/content-api.ts`: apply `orderBy`/`pageWindow`, skip the count query when `withCount=false`, and build page or offset meta (`pageCount = ceil(total/pageSize)`, 0 when empty). Pass `CONTENT_API_MAX_PAGE_SIZE` (T905) into `limits` in `resolveSchema`. Run T936–T937 to green.

**Checkpoint, MVP complete**: token-gated, rate-limited Strapi filter, sort and paginate, with safe errors. Run `/code-review` and demo here.

---

## Phase 7: User Story 4 — One document and single types (P2)

- [X] T941 [P] [US4] HTTP tests in `apps/api/tests/content-api.routes.integration.test.ts`, with a valid token:
  - a published `documentId` → 200 `{ data: item, meta: {} }`
  - draft-only, soft-deleted and unknown documents → identical 404 `NotFoundError` bodies
  - `not-a-uuid` → 400; `filters`/`sort`/`pagination` on the detail route → 400
  - single type → `data` is an object; with nothing published → 404; `/:singleSlug/:id` → 404
  - an old slug path `/category/finance` → 400 (the slug route is gone)
- [X] T942 [US4] Add `findOne(slug, documentId, query)` and `findSingle(slug, query)` to `packages/auth/src/content-api.ts`, on `publishedBase`. `findSingle` takes the published document with the earliest `documents.created_at` in the locale (plan, "Complexity Tracking").
- [X] T943 [US4] In `apps/api/src/routes/content-api.ts`, branch `GET /:slug` on `schema.kind`, and add `GET /:slug/:documentId` with the UUID check (400), detail-only parameters (`route: "detail"`) and 404 for single types. Run T941 to green.

---

## Phase 8: User Story 5 — Field selection (P2)

- [X] T944 [P] [US5] Unit tests in `packages/domain/tests/content-query/fields-populate.test.ts`:
  - `fields=a,b` parses the same as `fields[0]=a&fields[1]=b`
  - unknown or relation/media/component/dynamiczone fields → 400; system fields allowed
  - `populate` as `*`, a string, an array or a nested object → `populateRequested: true`
  - a malformed `populate` → 400
- [X] T945 [P] [US5] HTTP tests in `apps/api/tests/content-api.fields.integration.test.ts`, with a valid token:
  - `fields[0]=title` → items with exactly the keys `id`, `documentId`, `title`
  - `fields[0]=publishedAt` included
  - `populate=*` → `meta.notices[0] === "populate is not yet supported; relations and media are returned unexpanded"` on the list, detail and single routes
- [X] T946 [US5] Implement `parseFields` and `parsePopulate` in `packages/domain/src/content-query/parse-fields.ts` and wire them into `parse-query.ts`. Apply the projection in `toItem` and add `meta.notices` in `packages/auth/src/content-api.ts`. Run T944–T945 to green.

---

## Phase 9: User Story 6 — Tests run in CI (P2)

- [X] T947 [P] [US6] HTTP draft-leak fixture in `apps/api/tests/content-api.draft-leak.integration.test.ts`: with a valid `content:read` token, draft-only content → 0 rows on the list route and 404 on the detail and single routes, under filters, sort and `fields` (SC-906, constitution §VI)
- [X] T948 [US6] Confirm the coverage gate: `pnpm --filter @peggy/domain test` reports ≥ 80% branches on `src/content-query/**`. Add cases if it's short; lowering the threshold isn't an option.
- [ ] T949 [US6] Push the branch and verify CI:
  - the `test` job passes with no DB
  - the `integration` job's log shows the auth and api draft-leak suites ran
  - a deliberately broken draft-leak assertion fails the job; revert it afterwards

  Record the run URL in `research.md`, "Verify-live results". If GitHub Actions is unavailable (T035 open), say so and run the job's steps locally.

---

## Phase 10: Polish & cross-cutting

- [X] T950 [P] Document the three routes in `apps/api/src/openapi.ts`: a `bearerAuth` security scheme on all three, the parameters (`filters` as a deepObject, `sort`, `pagination`, `fields`, `locale`, `populate`), the item schema, the list/single envelopes, the page/offset meta and the error envelope with all six error names. Remove the old slug-lookup entry.
- [X] T951 [P] Add `apps/api/tests/openapi-coverage.test.ts`. It walks the Express router stack of the app from `createApp` and fails if any mounted `METHOD path` has no OpenAPI entry (FR-029, research R-16). Add entries for any existing routes it finds missing.
- [X] T952 [P] Add `apps/api/tests/arch-p01.test.ts`, which fails if `apps/api/src/routes/content-api.ts` imports `@peggy/db`, `drizzle-orm` or `pg` (P-01; full dependency-cruiser tooling is a follow-up).
- [ ] T953 [P] Add the scripts in `packages/auth/package.json`:
  - `seed:content-api` (`packages/auth/scripts/seed-content-api.ts`): seeds the quickstart §2 data and prints a fresh `content:read` token
  - `bench:content-api` (`packages/auth/scripts/bench-content-api.ts`): seeds 1,000 published documents and times 50 list requests, printing p50/p95
- [ ] T954 Strapi example suite (SC-902, fixes analysis A1). Add `apps/api/tests/content-api.strapi-examples.integration.test.ts` with ≥ 15 query examples taken from Strapi v5's REST API documentation, covering filters, logical operators, sort, both pagination modes, `fields` and `locale`. Each example has an expected `documentId` list and meta written down for a fixed seed dataset. Expected results follow Strapi's documented behavior except for the differences in contracts/content-api.md ("Compatibility notes"). Cite the doc section for each example in a comment.
- [ ] T955 Run quickstart.md §2–§5 live against the dev API. Record the results, the p95 (SC-908 target < 300 ms) and any gaps in `research.md`, "Verify-live results". If p95 misses, record a GIN/expression index as a follow-up; don't add it.
- [ ] T956 [P] Update `README.md` with a "Content API" section: base path, how to create a `content:read` token, the Bearer header, the rate limit, a Strapi-compatibility summary and the differences, plus `pnpm db:test:setup` and the `test` vs `test:integration` split in the dev commands.
- [ ] T957 Final gates: `pnpm typecheck`, `pnpm test` with no DB, `pnpm --filter @peggy/auth test:integration`, `pnpm --filter @peggy/api test:integration`, and the admin tests (unchanged, 90/90). Then mark this slice's tasks complete in this file.

---

## Dependencies & execution order

- **Setup (T901–T908)**: T907 depends on T902 and T906; T908 depends on T902, T903 and T907. Everything else can run in parallel.
- **Foundational (T909–T917)**: depends on Setup. T910 ∥ T911; T912 needs both; T913 needs T909 and T912; T914 needs T909; T915 needs T904 and T912; T916 needs T913 and T915; T917 needs T913.
- **US7 (T918–T923)**: depends on Foundational. It gates every HTTP test that follows.
- **US1 (T924–T931)**: depends on Foundational and US7 (its HTTP wiring returns 401 until US7 lands). T924–T929 (domain and SQL) can start alongside US7.
- **US2 (T932–T935)**: depends on US1's T928 (it extends `parse-query.ts`).
- **US3 (T936–T940)**: depends on US1 (it extends `list` and the SQL emitter). It can run alongside US2 if `parse-query.ts` edits are coordinated.
- **US4 (T941–T943)** ∥ **US5 (T944–T946)**: both depend on US2.
- **US6 (T947–T949)**: depends on US4 (the single route) and on all suites existing.
- **Polish (T950–T957)**: after US1–US5. T950–T953 and T956 can run in parallel. T954 needs US3; T955 needs T953.

### Story completion order

`Setup → Foundational → US7 → US1 → US2 → US3 (MVP) → US4 ∥ US5 → US6 → Polish`

## Parallel examples

- **Setup**: T901 ∥ T902 ∥ T903 ∥ T904 ∥ T905 ∥ T906.
- **Foundational**: T910 ∥ T911; then T913 ∥ T914 ∥ T915.
- **US7 tests**: T918 ∥ T919 ∥ T920. The domain work in US1 (T924, T925, T927) can run alongside US7 too.
- **US4 ∥ US5**: T941–T943 and T944–T946.
- **Polish**: T950 ∥ T951 ∥ T952 ∥ T953 ∥ T956.

## Implementation strategy

1. **MVP = US7 + US1 + US2 + US3**, all the P1 stories: a token-gated, rate-limited Strapi filter, sort and paginate API with safe errors. That fixes every audit defect (SC-903) and the constitution §VI violations. Stop there, run `/code-review`, and demo.
2. **Increment 2 = US4 + US5**: detail and single-type routes, field selection, populate placeholder.
3. **Increment 3 = US6 + Polish**: the CI proof, the Strapi example suite, OpenAPI and its coverage check, the benchmark and docs.
4. Each phase ends at a checkpoint where the full test suite is green. Commit per task or small group with `feat(content-api): T9xx …`.
