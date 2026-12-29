# Quickstart: Validate Slice 9 (Strapi-Compatible Content API)

## Prerequisites

- Docker running; `docker compose -f docker-compose.dev.yml up -d`
- `pnpm install`
- Dev DB migrated: `pnpm --filter @peggy/db migrate` (applies `0008_content_query_fns`)
- Test DB: `pnpm db:test:setup` (creates and migrates `peggy_test`)
- API running: `pnpm --filter @peggy/api dev` (port 3000)
- A content token. Sign in as the super-admin, then create one:

```bash
curl -s -c c.txt -X POST localhost:3000/api/auth/sign-in/email -H "Content-Type: application/json" \
  -H "Origin: http://localhost:3001" -d '{"email":"admin@example.com","password":"adminpass123"}'
T=$(curl -s -b c.txt -X POST localhost:3000/api/v1/tokens -H "Content-Type: application/json" \
  -d '{"name":"qa","scopes":["content:read"]}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $T"
```

Every request below sends `-H "$H"` unless stated otherwise.

## 1. Automated suites (must run, not echo)

```bash
pnpm --filter @peggy/domain test            # parser/validator unit tests + coverage (≥80% branches)
pnpm --filter @peggy/auth test:integration  # SQL emitter, service, token auth, draft-leak fixture
pnpm --filter @peggy/api test:integration   # HTTP: routes, errors, tokens, rate limit, OpenAPI coverage
pnpm test                                   # unit suites only, same as CI's `test` job (no DB)
```

Expected: all green, and the coverage report shows `content-query/**` branches ≥ 80%.

## 2. Live smoke (seeded data)

Seed with `pnpm --filter @peggy/auth seed:content-api`: a collection `qa-articles` (fields `title` text, `views` number, `featured` boolean, `releasedOn` date, `slug` uid) with 25 published documents with ties on `views`, 2 draft-only documents, and a single type `qa-home`.

Set `B=http://localhost:3000/api/v1/public` and check:

| Request | Expect |
|---|---|
| `$B/qa-articles` | 200, 25 items flat (`data[0].title`), `meta.pagination.pageCount` present, no drafts |
| `$B/qa-articles?filters[views][$gt]=9` | numeric comparison (10 ∈, 9 ∉) |
| `$B/qa-articles?filters[$or][0][title][$containsi]=LAUNCH&filters[$or][1][featured]=true` | union of both sets |
| `$B/qa-articles?filters[$and][0][$or][0][title][$containsi]=a&filters[$and][0][$or][1][views][$gte]=5` | depth-6 key honored (R-01) |
| `$B/qa-articles?filters[title][$contains]=100%25` | `%` matched literally |
| `$B/qa-articles?filters[releasedOn][$between][0]=2026-01-01&filters[releasedOn][$between][1]=2026-06-30` | inclusive range |
| `$B/qa-articles?sort=views:desc,title:asc` and `sort[0]=views:desc&sort[1]=title:asc` | identical order |
| `$B/qa-articles?pagination[page]=2&pagination[pageSize]=10` | items 11–20, `{page:2,pageSize:10,pageCount:3,total:25}` |
| `$B/qa-articles?pagination[start]=20&pagination[limit]=10` | 5 items, `{start:20,limit:10,total:25}` |
| `$B/qa-articles?fields[0]=title` | items have only `id`, `documentId`, `title` |
| `$B/qa-articles?populate=*` | 200, `meta.notices` present |
| `$B/qa-articles/<documentId>` | 200 object; draft-only id → 404 |
| `$B/qa-home` | 200 object (not array) |

## 3. Audit regressions (all must be 400, Strapi error shape, no SQL)

`filters[title][$containz]=a` · `filters[nope]=x` · `foo=bar` · `pagination[page]=0` · `pagination[pageSize]=abc` · `pagination[pageSize]=500` · `pagination[page]=1&pagination[start]=0` · `filters[featured][$gt]=1` · `filters[views][$gt]=abc` · `filters[releasedOn][$between][0]=2026-01-01` · `$B/qa-articles/not-a-uuid`

Check: `grep -iE "select|params:|at .*\.ts" <body>` finds nothing for any response.

## 4. Access (all must match; SC-909)

| Request | Expect |
|---|---|
| `$B/qa-articles` with no header | 401 `UnauthorizedError` |
| `-H "Authorization: Token $T"` / `-H "Authorization: Bearer nope"` | 401, same body |
| Revoke the token (`DELETE /api/v1/tokens/:id`), retry | 401, same body |
| Token created with `"scopes":[]` | 403 `ForbiddenError` |
| Admin session cookie only (`-b c.txt`), no Bearer | 401 (cookies not accepted) |
| Valid token, `$B/qa-articles/<draft-only id>` | 404 (token never unlocks drafts) |
| 101 requests in under a minute from one IP | the 101st is 429 `RateLimitError` with `Retry-After` |

## 5. Performance (SC-908)

`pnpm --filter @peggy/auth bench:content-api` seeds 1,000 published docs and times 50 list requests (page of 25, one filter, one sort). Expect p95 under 300 ms locally. Record the numbers in `research.md` under "Verify-live results".
