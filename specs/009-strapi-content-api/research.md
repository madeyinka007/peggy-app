# Research: Strapi-Compatible Content API (Slice 9)

All findings below were verified against the repository on 2026-12-29 (Express 4.21.2, qs 6.13.0, Postgres 16, Drizzle). Each item: Decision / Rationale / Alternatives considered.

## R-01 Query-string parsing

**Finding (verified)**: Express 4's default "extended" parser calls `qs.parse` with qs defaults: `depth: 5`, `arrayLimit: 20`. Both silently corrupt valid Strapi queries:

- `filters[$and][0][$or][0][title][$containsi]=a` (6 bracket levels) parses to `{ title: { "[$containsi]": "a" } }`: the operator becomes a literal key.
- `filters[x][$in][25]=z` (index > 20) parses to `{ $in: { "25": "z" } }`, an object instead of an array.

**Decision**: The content-API router ignores `req.query` and parses the raw query string itself (`req.originalUrl` after `?`) with `qs.parse(raw, { depth: 10, arrayLimit: 100, parameterLimit: 1000, allowPrototypes: false, allowDots: false, strictNullHandling: false })`. `qs` becomes an explicit dependency of `apps/api`.

**Rationale**: Fixes both corruptions; `allowPrototypes: false` closes the `__proto__` key hazard Express's setting leaves open. Scoping to the router avoids changing query parsing for the admin routes.

**Alternatives**: `app.set("query parser", …)` app-wide in `@peggy/http` (rejected: changes behavior for every admin route in a slice about the public API). Strapi's own dependency on `qs` defaults (rejected: those are the defaults that corrupt).

## R-02 Where parsing/validation vs SQL generation live (P-01, P-02)

**Decision**: Split into three layers:

1. `packages/domain/src/content-query/`: **pure** parser/validator. Input: the qs-parsed object plus a `SchemaDescriptor` (field names → registry types, kind, localized flag) and limits. Output: a typed `ContentQuery` AST or a list of `ValidationIssue`s. No Express, Drizzle or DB imports.
2. `packages/auth/src/content-query-sql.ts`: **SQL emitter**. Compiles the AST to Drizzle `sql` fragments (filters, order by, limit/offset, field projection).
3. `packages/auth/src/content-api.ts`: **service**. Resolves the content type and its fields by slug, runs list/one/single queries, maps rows to flat items. Gets its DB handle by injection (`initContentApi(db)`), like `initMediaService`.

The router (`apps/api/src/routes/content-api.ts`) only parses, calls the service and maps errors. It never imports `@peggy/db` (fixes the existing public handlers, which build a DB client inline and break P-01).

**Rationale**: The constitution names the filter compiler as a domain module with ≥ 80% branch coverage. Putting all validation logic in the pure layer makes that coverage achievable with fast unit tests. SQL correctness is covered by integration tests.

**Alternatives**: Keep everything in `query-engine.ts` (rejected: untestable without a DB, and that is the current state). Use Drizzle's relational query builder (rejected: it cannot express JSONB path predicates without raw `sql`).

## R-03 DB client reuse

**Finding (verified)**: `query-engine.ts` and `documents.ts` call `getDb()` → `createDbClient()` on **every query**. Each call constructs a new `pg.Pool` that is never closed, so pools leak per request. This would break SC-908 under load and exhaust Neon connections on Lambda.

**Decision**: The content-API service receives the single `DbClient` created in `server.ts`/`lambda.ts`. `query-engine.ts`'s `queryPublished`/`getPublishedBySlug` are deleted. They have no other callers after the route swap except the draft-leak test, which moves to the new service.

**Alternatives**: Memoize inside `getDb()` (deferred: fixes it globally but touches every admin path; tracked as a follow-up, out of scope).

## R-04 Type-aware comparison on JSONB

**Decision**: Every leaf predicate extracts the value according to the field's registry type:

| Registry type | Extract expression | Notes |
|---|---|---|
| number | `CASE WHEN jsonb_typeof(data->'f')='number' THEN (data->>'f')::numeric END` | Write-time validation guarantees `typeof number`. The guard covers legacy rows. |
| boolean | `CASE WHEN jsonb_typeof(data->'f')='boolean' THEN (data->>'f')::boolean END` | |
| date, datetime, time | `peggy_try_timestamptz(data->>'f')` (`time`: `peggy_try_time`) | Stored as unvalidated strings; a bad value must not 500 the query. |
| text-like (text, richtext, markdown, email, uid, enumeration) | `data->>'f'` | |

`peggy_try_timestamptz(text)` and `peggy_try_time(text)` are `IMMUTABLE` plpgsql functions returning NULL on cast failure. They are added by a normal Drizzle migration, `0008_content_query_fns.sql`, which runs in the blocking CI migrate job. That is not in-request DDL (DB-03).

The field name is always a bound parameter (`data->$n`), never interpolated. Client values are coerced and validated in the domain layer (R-05) before reaching SQL, so `::numeric` casts never see client-supplied junk.

**Alternatives**: Lexical comparison of ISO strings (rejected: wrong across timezones and mixed date/datetime formats). Extracted typed columns per field (rejected: per-type DDL violates Principle II).

## R-05 Operator semantics

**Decision** (matches Strapi v5 where Strapi is defined; deliberate choices are flagged ⚑):

- `$eq`/`$ne` use `=` / `IS DISTINCT FROM` ⚑ (`$ne` includes documents where the field is missing or null, which is what frontend authors expect from "not equal").
- `$eqi`/`$nei` use `lower(x) = lower(v)` / `IS DISTINCT FROM`.
- `$lt $lte $gt $gte` work on the typed extract. They are only valid for number/date/datetime/time/text types, and invalid on boolean (400).
- `$in`/`$notIn` need a non-empty or empty array. `$in: []` is `FALSE` and `$notIn: []` is `TRUE` (spec edge case).
- `$contains`, `$notContains`, `$startsWith`, `$endsWith` use `LIKE` with an escaped pattern (`\`, `%`, `_` escaped, `ESCAPE '\'`). The `…i` variants use `ILIKE`. These are text-like types only.
- `$null: true|false` and `$notNull: true|false` test whether the key is absent or JSON `null`. Values must be booleans (`"true"`/`"false"` strings from the query string are accepted and coerced).
- `$between: [a, b]` means `x >= a AND x <= b` (inclusive). It needs exactly 2 values.
- `$and`/`$or` take arrays of filter objects. `$not` takes one filter object. Every leaf is wrapped as `COALESCE(pred, false)` ⚑ so `$not` inverts cleanly under SQL NULL semantics.
- A bare value or bare array on a field means `$eq` / `$in`, as in Strapi.
- Query-string values are strings: the domain layer coerces them per field type. A number field with `"abc"` is a 400, and a boolean only accepts `true`/`false`/`1`/`0`.

**Limits**: depth ≤ 5 logical levels and ≤ 50 leaf conditions (FR-004). `$in` lists ≤ 100 values, bounded by `arrayLimit`.

## R-06 System fields

| API name | Source | Type |
|---|---|---|
| `id` | `documents.id` | uuid (opaque) |
| `documentId` | `documents.document_id` | uuid |
| `createdAt` | `documents.created_at` | datetime |
| `updatedAt` | published `document_versions.created_at` | datetime |
| `publishedAt` | `document_locales.published_at` | datetime |
| `locale` | `document_locales.locale` | text |

`documentId` filters accept only valid UUIDs (`$eq`, `$ne`, `$in`, `$notIn`, `$null` excluded); anything else is a 400. The registry already reserves all six names (`content-types.ts` `RESERVED_FIELD_NAMES`), so they cannot collide with content fields.

## R-07 Sorting & tiebreaker

**Decision**: Parse `sort` from a string (comma-split) or an array of strings. Each entry is `field[:asc|desc]`, case-insensitive direction. Each key uses the R-04 typed extract with `NULLS LAST`. Order: requested keys, then `documents.id ASC` as the deterministic tiebreaker. With no `sort`, the order is `createdAt:asc`, then the tiebreaker. Sorting is limited to sortable types (not relation, media, component, dynamiczone, json, richtext or markdown), with at most 5 keys.

## R-08 Pagination

**Decision**: Page mode (`page`, `pageSize`) and offset mode (`start`, `limit`) are mutually exclusive (400 if both are used). Values must be integers: `page ≥ 1`, `1 ≤ pageSize ≤ max`, `start ≥ 0`, `1 ≤ limit ≤ max`. Defaults: page mode `page=1, pageSize=25`; offset mode `start=0, limit=25`. If only one parameter of a mode is given, the other takes its default. The max comes from env `CONTENT_API_MAX_PAGE_SIZE`, default 100, validated in `@peggy/config`. `withCount` defaults to `true`; when `false`, the count query is skipped. Meta shapes follow Strapi (`pageCount` = `ceil(total/pageSize)`; 0 when total is 0).

`limit=-1` (Strapi's "all") is **not supported** and returns 400. It conflicts with the cap.

## R-09 Field selection & populate placeholder

- **`fields`**: a string (comma-split) or an array. Each name must be a content field of a non-relation type or a system field. `id` and `documentId` are always included. Projection happens in the response mapper, not in SQL, because a JSONB subset can't be selected cheaply per key and payloads are small.
- **`populate`**: accepted as `*`, a string, an array, or a nested object, with shape-only validation. Nothing is expanded. When present, `meta.notices = ["populate is not yet supported; relations and media are returned unexpanded"]`. Relation, media, component and dynamiczone values come back exactly as stored in `data` (today's behavior).

## R-10 Routes & single types

- `GET /api/v1/public/:slug` lists a collection, or returns the single object for a single type.
- `GET /api/v1/public/:slug/:documentId` gets one document of a collection type. On a single type it's a 404. A non-UUID `documentId` is a 400.
- **Single-type data rule**: the published document with the earliest `createdAt` in the locale. The admin API doesn't stop a second single-type document being created today; preventing that is noted as a follow-up.
- **Slug lookup is removed** (FR-025). Clients use `filters[<uidField>][$eq]=…`.
- **`locale`**: must be an active `locales.code`, otherwise 400. When omitted, the default locale is used.

## R-11 Errors

`ContentApiError` (domain) has `status` and `name` (`ValidationError` 400 | `UnauthorizedError` 401 | `ForbiddenError` 403 | `NotFoundError` 404 | `RateLimitError` 429 | `InternalServerError` 500), plus `message` and `details`. `details.errors` holds `{ path: string[], message }` items, matching Strapi's `ValidationError.details.errors`.

The router's error middleware maps known errors directly. Anything unknown is logged server-side with the request id and returned as a generic 500 body. Messages never interpolate SQL or DB errors (FR-027).

## R-12 Tests that actually run (FR-028, SC-906)

**Findings (verified)**:

- `packages/auth` and `packages/domain` both have `"test": "echo \"no tests yet\""`, so `pnpm test` (`nx run-many -t test`) runs nothing there.
- `packages/auth/vitest.config.ts` already targets `peggy_test`, but that database doesn't exist locally.
- The CI `integration` job has a Postgres 16 service but runs `echo "integration tests pending"`.

**Decision**:

- **`packages/domain`**: add vitest; `test` runs unit tests with coverage (threshold: 80% branches on `content-query/**`).
- **`packages/auth`**: split into `test:unit` (no DB) and `test:integration` (needs `DATABASE_URL`). `test` runs **only `test:unit`**, because CI's `test` job runs `pnpm test` with no Postgres service (verified in `.github/workflows/ci.yml`). Integration suites run only through `test:integration`, locally and in the CI `integration` job.
- **`apps/api`**: add vitest, supertest and a `vitest.config.ts` defaulting `DATABASE_URL` to `peggy_test` (same pattern as `packages/auth/vitest.config.ts`). It gets the same `test` (unit, HTTP tests with stubbed services) vs `test:integration` (HTTP + DB) split. This is set up in Phase 1, because story phases write `apps/api` tests.
- **Root script `db:test:setup`**: creates `peggy_test` if missing and runs migrations against it.
- **CI `integration` job**: create `peggy_test` on the service, migrate, run `pnpm --filter @peggy/auth test:integration`. The draft-leak suite is included, making it the hard gate the constitution requires.

## R-13 Performance (SC-908)

1,000 published docs, one page of 25: the plan uses 2 queries (count + page) over an indexed join (`document_locales` PK, `documents.content_type_id`). JSONB predicates scan within one content type, which is acceptable at this scale. A GIN index on `document_versions.data` is **not** added in this slice. A seeded benchmark in the quickstart verifies the target, and GIN/expression indexes are the documented next step if it misses.

## R-14 Token authentication (FR-030, FR-031, FR-033)

**Finding (verified)**:
- `api_tokens` stores `prefix` (`pk_`/`sk_`), a SHA-256 `hashedToken`, `scopes text[]`, `revokedAt` and `lastUsedAt`.
- `validateToken` (`packages/auth/src/tokens.ts`) checks the hash and revocation and updates `lastUsedAt`, but uses the per-call `getDb()` pool (R-03).
- `bearerTokenAuth` additionally builds a Better Auth instance per call to load the user.
- Nothing checks scopes anywhere.

**Decision**: The content-API service gets `authenticateContentRequest(authorizationHeader)`, which uses the injected db:
1. Header must match `^Bearer (pk_|sk_)[0-9a-f]{64}$`; otherwise 401.
2. Look up the hashed token joined with `user` in **one query**: `revoked_at IS NULL`, `user.is_active = true`. No row → 401.
3. `content:read` ∉ `scopes` → 403.
4. Update `last_used_at` with a fire-and-forget query. A failure here is logged and doesn't fail the request.

Every 401 uses one fixed body (`message: "Missing or invalid API token"`), so callers can't tell which check failed. It runs as router middleware before query parsing, so unauthenticated requests never reach the parser.

**Rationale**: This reuses the existing token model and hashing, with no schema change. One indexed query per request (`hashed_token` is unique) keeps it fast and avoids the per-call Better Auth instance.

**Alternatives**: Reuse `authenticate()` from `middleware.ts` (rejected: per-call pools and Better Auth instance, and it also accepts session cookies, which would let an admin browser session read the public API). Session cookies are deliberately not accepted on the content API.

## R-15 Public rate limit (FR-032, constitution VI)

**Finding (verified)**: `checkRateLimit(store, key, limit, windowMs)` in `packages/http/src/rate-limit.ts` already stores counters in Postgres (table `rate_limits`). `createApp` applies it only to `/api/auth` (5/min/IP).

**Decision**: In `createApp`, add a second limiter on `/api/v1/public`: key `public:<ip>`, 100 requests per 60 s, taken from the `RATE_LIMIT_PRESET` `lambda` values. Over the limit it returns 429 in the content-API error envelope (`RateLimitError`) with `Retry-After` set to the seconds left in the window. Like the auth limiter, it fails open on store errors and logs them. It's registered before routes, so it runs before token checks (US7 AC5).

**Alternatives**: Limit per token (deferred to Slice 11 quotas). An in-memory limiter (rejected by constitution VI).

## R-16 OpenAPI route coverage (FR-029, constitution VII)

**Finding (verified)**: No OpenAPI snapshot or coverage test exists in the repo. No dependency-cruiser config exists either; that's a pre-existing gap, out of scope.

**Decision**: Add `apps/api/tests/openapi-coverage.test.ts`. It enumerates the Express router stack of the app built by `createApp` and fails if any mounted `METHOD path` lacks an entry in the OpenAPI document. Starting with the content-API routes (plus any existing routes it finds missing) keeps this slice's routes honest. Generating a TypeScript client is out of scope.
## Baseline (T908, 2026-12-29)

- `pnpm db:test:setup` created and migrated `peggy_test` (migrations 0000–0007).
- `pnpm --filter @peggy/auth test:integration` on `peggy_test`: **9 files, 65 tests, all pass**, including `documents-draft-leak.test.ts` and `draft-leak.fixture.test.ts`. These suites had never run before; the `test` script was a no-op.
- `pnpm --filter @peggy/auth test` (no DB): 2 files, 10 tests pass. Unit tests are now named `*.unit.test.ts` (`documents.convergence.test.ts` was renamed); `test` runs `vitest run .unit.test`.
- **Pre-existing, not fixed in this slice**: the admin app's `test` target depends on `build` (nx `targetDefaults`), and `next build` fails without `NEXT_PUBLIC_API_URL` (`Error: NEXT_PUBLIC_API_URL is not set` while prerendering `/content-types`). Root `pnpm test` therefore fails locally unless that variable is exported. Admin unit tests themselves pass (90/90). ESLint also can't load `typescript-eslint` (known since T028).
- **Build fix made during Setup**: adding `@types/qs` to `apps/api` triggered TS2742 (non-portable inferred types) on all 8 exported Express routers. They now carry an explicit `: Router` annotation.

## Verify-live results (T955, 2026-12-29)

Run against the dev API (`pnpm --filter @peggy/api dev`, DB `peggy_slice6`) after `pnpm --filter @peggy/auth seed:content-api`.

**§2 smoke: all pass.** 25 flat items with `pageCount`, no drafts. `$gt=9` returns only 10 and 50 (numeric). `$or` gives the union (15). The depth-6 `$and/$or` key is honored (20). `100%25` matches only "100% growth". `$between` is inclusive (13 rows, Jan–Jun). Comma and array sort give identical order. Page 2/10 returns `{2,10,3,25}`. Offset 20/10 returns 5 items with `{20,10,25}`. `fields[0]=title` returns `{id, documentId, title}`. `populate=*` adds `meta.notices`. Detail returns an object; a draft-only id gives 404. The `qa-home` single type returns an object.

**§3 audit regressions: all pass.** All 11 requests return 400 `ValidationError` with a specific message. None of the bodies matches `select|params:|at .*\.ts`.

**§4 access: all pass.** No header, `Token …` and `Bearer nope` return byte-identical 401 bodies. A session cookie alone gets 401. A revoked token gets 200 before revocation and the identical 401 after. A token with empty scopes gets 403 `ForbiddenError`. `last_used_at` is updated. A valid token on a draft id gets 404. Request #101 in a fresh window returns 429 `RateLimitError` with `Retry-After: 58`, and it does so without a token too, because the limit runs before auth.

**§5 performance: pass.** `bench:content-api` on `peggy_test` covers 1,000 published docs, 5 query shapes and 50 timed runs after 5 warm-ups, measured in-process without HTTP: **p50 9.1 ms, p95 15.5 ms, max 16.3 ms**, against the SC-908 target of < 300 ms. No index is needed at this scale.

**CI (T949).** This is the first green `unit` and `integration` run in the repo's history: https://github.com/madeyinka007/peggy-app/actions/runs/52624771122 (`workflow_dispatch` on `009-strapi-content-api`).
- `unit` passes with no DB.
- The `integration` log shows `documents-draft-leak.test.ts`, `draft-leak.fixture.test.ts` and `content-api.draft-leak.integration.test.ts` running and passing.
- Gate proof: a deliberately broken draft-leak assertion on a throwaway branch failed `integration`, while `unit` still passed (https://github.com/madeyinka007/peggy-app/actions/runs/52625171078). The branch was deleted afterwards.
- Fixes needed for fresh checkouts: root `@types/node`, `@peggy/shared` declared in `@peggy/storage`, and `NEXT_PUBLIC_API_URL` set for the `unit` job.
- Still red, and predating this slice: `lint-typecheck-boundaries` (`typescript-eslint` is not installed, so `eslint.config.mjs` can't load) and `audit` (`next@15.1.0` has a critical advisory, React flight RCE, patched in ≥ 15.1.9; it reaches the admin app directly and through `better-auth`).

### Follow-ups found during implementation (not fixed in this slice)

- **Pool per call.** `getDb()` in `documents.ts`, `content-types.ts`, `components.ts` and `fields.ts` creates a new `pg` pool on every call and never closes it. Seeding 1,000 documents through `createDocument` + `publishDocument` exhausts `max_connections` (100). The bench seeds with set-based SQL for that reason. Fix: inject one client at boot, as `initContentApi` does.
- **`deleteField`** only updates the field's timestamp; it doesn't deprecate or remove the field (found during the slice 9 baseline).
- **Relation values.** Document validation rejects plain values for `relation` fields, so content-API tests leave relation fields unset until slice 10 defines relation storage.
