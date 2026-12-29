# Implementation Plan: Strapi-Compatible Content API — Query Engine & Routes (Slice 9)

**Branch**: `009-strapi-content-api` | **Date**: 2026-12-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/009-strapi-content-api/spec.md`

## Summary

Replace the public read API at `/api/v1/public/:slug` with a Strapi v5–compatible one:

- the full filter operator set with nested logic and type-aware comparisons
- multi-field sort with a deterministic tiebreaker
- page and offset pagination
- `fields` selection
- a get-by-`documentId` route and single-type routes
- Strapi's flat item shape and error envelope

`populate` is accepted but not expanded. Every route requires a Bearer API token with the `content:read` scope and is rate limited to 100 req/min/IP (constitution §VI).

The approach splits the query path into three layers:
- a pure parser/validator in `@peggy/domain`, unit-tested to ≥ 80% branch coverage
- a SQL emitter plus content-API service in `@peggy/auth`, with an injected DB client and integration tests on `peggy_test`
- a thin router in `apps/api` that parses the raw query string itself, because Express's default qs settings corrupt deep Strapi filters (research R-01)

The test scripts and the CI integration job are fixed so these suites and the draft-leak gate actually run. Token checks reuse the existing `api_tokens` model through one indexed query on the injected DB (research R-14), and the rate limit reuses the existing Postgres-backed `checkRateLimit` (R-15).

## Technical Context

**Language/Version**: TypeScript 5.6 on Node.js 22 LTS

**Primary Dependencies**: Express 4.21 (API), Drizzle ORM (SQL), `qs` 6.13 (new explicit dep of `apps/api`), Vitest 4 (+ `@vitest/coverage-v8` in `@peggy/domain`; + supertest in `apps/api`)

**Storage**: PostgreSQL 16. No new tables. Migration `0008` adds two `IMMUTABLE` safe-cast SQL functions (R-04).

**Testing**:
- Vitest unit tests: `@peggy/domain`, no DB
- Vitest integration tests: `@peggy/auth`, against `peggy_test`
- CI: the Postgres 16 service runs the integration job

**Target Platform**: AWS Lambda (Node 22) via `serverless-http`. Local `listen()` in dev. Same artifact.

**Project Type**: web service (pnpm/Nx monorepo: `apps/api`, `packages/*`)

**Performance Goals**: p95 < 300 ms for one page of 25 over 1,000 published docs, locally (SC-908)

**Constraints**:
- No SQL, parameters or stacks in responses (FR-027)
- qs depth 10 / arrayLimit 100
- At most 5 levels of logical nesting and 50 conditions
- Max page size from config (default 100)
- Bearer token with `content:read` on every route; 100 req/min/IP, checked before the token

**Scale/Scope**:
- 3 routes, 21 operators + 3 logical operators
- About 6 new source files, 1 migration, about 4 test files
- CI and test-script wiring

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Status | How this plan complies |
|---|---|---|
| I / P-01 API never touches DB | ✅ **Fixes a violation** | New router calls an injected service only. The current public handlers, which `import("@peggy/db")` and build clients inline, are deleted. |
| I / P-02 Domain is framework-free | ✅ | `@peggy/domain/content-query` imports nothing from Express, Drizzle, Next, Cloudinary or Better Auth. Enforced by the existing arch rules. |
| I / P-03, P-04 | ✅ n/a | No storage or Next.js involvement |
| I "All reads flow through Query Engine" | ✅ | Content-API service and SQL emitter replace `query-engine.ts`, which is removed |
| II Metadata vs content | ✅ | JSONB predicates only. No per-type columns or tables. |
| III DB-02 / DB-03 | ✅ | No polymorphic FKs. Helper functions ship as a normal migration in the blocking CI migrate job, never in-request DDL. |
| IV Auth port | ✅ n/a | No auth changes |
| V Single project | ✅ | Same artifact on Lambda and local, with the DB client injected at boot in both `server.ts` and `lambda.ts` |
| VI Draft-leak fixture is a hard CI gate | ✅ **Fixes a violation** | Fixture today never runs (`test` echoes). Now part of `test:integration` in the CI integration job. |
| VI Public rate limit 100/min/IP | ✅ **Fixes a violation** | `createApp` adds a Postgres-backed limiter on `/api/v1/public` (research R-15). |
| VI Bearer tokens for public API | ✅ **Fixes a violation** | Every content-API route requires a `pk_`/`sk_` token with `content:read` (FR-030, FR-031; research R-14). Session cookies aren't accepted. |
| VI Draft-leak fixture uses a public token | ✅ | Fixture runs with a valid `content:read` token and still gets 0 rows / 404 (SC-906). |
| VI CORS allowlist | ✅ | Unchanged |
| VII Filter compiler ≥ 80% branch coverage | ✅ | Coverage threshold enforced on `content-query/**` in the domain test run |
| VII OpenAPI covers 100% of routes | ✅ | Three routes and schemas added, plus a route-coverage test (FR-029, research R-16) |
| VII Arch tests / dependency-cruiser | ⚠️ **Pre-existing gap** | No arch tooling exists in the repo. This slice adds a P-01 import check on the new router only; full tooling is a follow-up. |
| Workflow: branch from `develop` | ⚠️ **Pre-existing gap** | No `develop` branch exists; every slice so far branched from `main`. Unchanged here. |

**Gate result: PASS.** Re-check after `/speckit-analyze` remediation (2026-12-29): PASS. The design brings five existing violations into compliance: P-01, the draft-leak gate, the public rate limit, Bearer tokens on the public API, and OpenAPI coverage. Two workflow/tooling gaps predate this slice and are listed above as follow-ups, not waived.

## Project Structure

### Documentation (this feature)

```text
specs/009-strapi-content-api/
├── spec.md
├── plan.md              # this file
├── research.md          # R-01..R-13 decisions
├── data-model.md        # AST types, validation matrix, migration 0008
├── quickstart.md        # automated + live + regression + perf validation
├── contracts/
│   └── content-api.md   # routes, params, item/meta/error shapes
├── checklists/
│   └── requirements.md
└── tasks.md             # /speckit-tasks (not yet created)
```

### Source Code (repository root)

```text
packages/domain/
├── src/content-query/
│   ├── types.ts            # SchemaDescriptor, ContentQuery, FilterNode, SortKey, errors
│   ├── operators.ts        # operator table: allowed types, arity, coercion
│   ├── parse-filters.ts    # filters → FilterNode (depth/condition limits)
│   ├── parse-query.ts      # top-level: sort, pagination, fields, locale, populate
│   └── index.ts
├── tests/content-query/    # unit tests (≥80% branches)
├── vitest.config.ts        # new
└── package.json            # test script + vitest/coverage devDeps

packages/auth/src/
├── content-query-sql.ts    # FilterNode/SortKey → drizzle sql (typed extracts, LIKE escaping)
├── content-api.ts          # initContentApi(db); authenticateContentRequest; list/one/single; row → flat item; fields projection
├── content-api.integration.test.ts
├── documents-draft-leak.test.ts   # retargeted to content-api service
└── query-engine.ts         # DELETED

packages/db/drizzle/0008_content_query_fns.sql   # peggy_try_timestamptz / peggy_try_time
packages/config/src/        # CONTENT_API_MAX_PAGE_SIZE (default 100)
packages/http/src/app.ts    # /api/v1/public limiter: 100/min/IP, Postgres store, 429 RateLimitError

apps/api/src/
├── routes/content-api.ts   # token middleware, raw qs parse, service calls, Strapi error middleware
├── vitest.config.ts        # new; DATABASE_URL defaults to peggy_test
├── tests/                  # supertest HTTP tests + openapi-coverage.test.ts
├── routes/documents.ts     # public handlers + publicDocumentsRouter removed
├── server.ts, lambda.ts    # initContentApi(db); mount content-api router at /api/v1/public
└── openapi.ts              # 3 routes + schemas

package.json                # db:test:setup
.github/workflows/ci.yml    # integration job: create peggy_test, migrate, run auth test:integration
```

**Structure decision**: This fits the existing monorepo layout, so no new packages are needed. The pure logic goes to `@peggy/domain`, which exists but is empty today. DB-touching code stays with the other document services in `@peggy/auth`, and HTTP stays in `apps/api`.

## Complexity Tracking

| Deviation | Why accepted | Simpler alternative rejected because |
|---|---|---|
| Single-type "one document" rule is enforced at read time (earliest published), not at write time | The admin API doesn't stop a second single-type document today. A read rule makes the public response deterministic now. | A write-time guard changes the admin document API, which is out of scope. It's noted as a follow-up. |

## Follow-ups (not in this slice)

- Memoize `getDb()` across admin services (pool-per-call leak, research R-03); raise its priority, since it affects Lambda and Neon connection limits
- `deleteField` keeps the row and only touches `updatedAt` despite its "deprecate" comment; add real deprecation
- Arch-boundary tooling (dependency-cruiser) and a `develop` branch, per the constitution
- Write-time single-type guard
- GIN or expression indexes if the SC-908 benchmark misses
- Slice 10: relations, `populate` and relation filters. Slice 11: tokenless Public role, per-type token scopes, per-token quotas, token expiry, private fields and `status=draft`.
