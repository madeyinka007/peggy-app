# Peggy CMS

Developer-focused headless CMS and scaffolding platform. See `docs/` for the full blueprint (v0.2.0).

## Quick start (dev)

```bash
cp .env.example .env.development
docker compose -f docker-compose.dev.yml up -d
pnpm install
pnpm --filter @peggy/db migrate # one-time: apply drizzle migrations
pnpm --filter @peggy/api dev # API on :3000
pnpm --filter @peggy/admin dev -- -p 3001 # admin on :3001
```

## Layout

- `apps/api` — Express API wrapped with `serverless-http` (AWS Lambda target)
- `apps/admin` — Next.js static export (AWS Amplify target)
- `packages/*` — shared packages (config, db, domain, auth, storage, http, shared)
- `docs/` — product, architecture, database, deployment, spike reports
- `ci/` — CI/deploy workflow samples (copy to `.github/workflows/` at implementation)

## Content API (Strapi v5–compatible)

Read-only and published content only. Base path: `/api/v1/public`.

| Route | Returns |
|---|---|
| `GET /api/v1/public/:slug` | collection type: `{ data: Item[], meta: { pagination } }`; single type: `{ data: Item, meta }` |
| `GET /api/v1/public/:slug/:documentId` | one item of a collection type |

Items are flat, as in Strapi v5: `{ id, documentId, ...fields, createdAt, updatedAt, publishedAt, locale }`. Errors use Strapi's shape: `{ data: null, error: { status, name, message, details } }`. A `ValidationError` lists every problem in `details.errors`, each with a `path`.

**Access.** Every request needs an API token with the `content:read` scope. Session cookies are not accepted.

```bash
# with an admin session cookie (c.txt):
curl -b c.txt -X POST localhost:3000/api/v1/tokens -H 'Content-Type: application/json' \
  -d '{"name":"my-frontend","scopes":["content:read"],"prefix":"pk_"}'
# → { "token": "pk_…" }  (shown once)

curl -H "Authorization: Bearer pk_…" \
  'localhost:3000/api/v1/public/articles?filters[title][$containsi]=hello&sort=publishedAt:desc&pagination[pageSize]=10'
```

Or run `pnpm --filter @peggy/auth seed:content-api`, which seeds demo content (`qa-articles`, `qa-home`) and prints a token.

- **401** `UnauthorizedError`: the token is missing, malformed, unknown or revoked, or its owner is inactive. The body is identical in every case.
- **403** `ForbiddenError`: the token is valid but lacks `content:read`.
- **429** `RateLimitError` with `Retry-After`: more than 100 requests/min per IP. This is checked before the token.

**Supported query parameters**

- `filters`: all 21 Strapi operators (`$eq $eqi $ne $nei $lt $lte $gt $gte $in $notIn $contains $notContains $containsi $notContainsi $startsWith $startsWithi $endsWith $endsWithi $null $notNull $between`).
  - Logic: `$and`, `$or` and `$not`.
  - Comparisons are type-aware: numbers compare numerically, dates as dates.
  - System fields can be filtered: `documentId`, `createdAt`, `updatedAt`, `publishedAt`, `locale`.
  - Limits: depth 5, 50 conditions, 100 `$in` values.
- `sort`: `sort=a:desc,b`, `sort[0]=a:desc`; up to 5 keys. Missing values sort last, and ties always resolve in a fixed order.
- `pagination`: either `page`/`pageSize` or `start`/`limit`, plus `withCount`. The default page size is 25; the maximum is `CONTENT_API_MAX_PAGE_SIZE` (default 100).
- `fields`, `locale`, and `populate` (accepted; see below).

**Differences from Strapi.**

- `id` is a UUID.
- Relation, media and component fields can't be filtered, sorted or selected yet.
- `populate` is accepted but not expanded; responses carry `meta.notices`.
- The negative operators (`$ne`, `$nei`, `$notIn`, `$notContains`, `$notContainsi`) and `$not` also match documents where the field is missing.
- `pagination[limit]=-1` is rejected.
- Unknown parameters, fields and operators return 400 instead of being ignored.

**Breaking change (slice 009): migrating from the old public API.** The pre-009 routes are gone.

| Before | Now |
|---|---|
| `GET /api/v1/public/:collectionSlug` with no auth | `GET /api/v1/public/:slug` with `Authorization: Bearer <content:read token>`; requests without a token get 401 |
| `GET /api/v1/public/:collectionSlug/:slug` (lookup by slug) | `GET /api/v1/public/:slug?filters[slug][$eq]=<slug>`, and take `data[0]`. The second path segment is now a UUID `documentId`, so anything else gets 400 |
| `{ documentId, data: { …fields }, slug, … }` | flat Strapi item `{ id, documentId, …fields, createdAt, updatedAt, publishedAt, locale }` |
| unknown query params ignored, bad values → 500 | 400 `ValidationError` with a path for each problem |

Dates in filters are compared in UTC. A value without an offset (`2026-01-01`, `2026-01-01T10:00`) means UTC; `Z` or `±hh:mm` is honored. If the API sits behind a reverse proxy or load balancer, set `TRUST_PROXY` (e.g. `1`), otherwise all clients share one rate-limit bucket.

Full contract: `specs/009-strapi-content-api/contracts/content-api.md`. OpenAPI: `GET /api/v1/openapi.json`.

## Tests

```bash
pnpm test                                    # unit tests, no DB
pnpm db:test:setup                           # once: create + migrate peggy_test
pnpm --filter @peggy/auth test:integration   # service + SQL against peggy_test
pnpm --filter @peggy/api test:integration    # HTTP suites against peggy_test
pnpm --filter @peggy/auth bench:content-api  # content API p50/p95 (SC-908)
```
