# Contract: Content API (public, read-only) — Slice 9

Base: `/api/v1/public`. Only published, non-deleted content is ever returned.

## Access (every route)

- **Header**: `Authorization: Bearer <pk_… | sk_…>`. The token must exist, not be revoked, belong to an active user, and carry the scope `content:read`.
- **Missing, malformed, unknown or revoked token, or inactive owner**: 401 `UnauthorizedError`, `message: "Missing or invalid API token"`. The body is identical in every case.
- **Token without `content:read`**: 403 `ForbiddenError`.
- **Rate limit**: 100 requests/min per client IP, checked before the token. Over the limit: 429 `RateLimitError` with a `Retry-After` header. Behind a reverse proxy, `TRUST_PROXY` must be set (e.g. `1`) so the client IP comes from `X-Forwarded-For`. The default (`false`) ignores that header, so it can't be spoofed.
- **Not accepted**: session cookies. Tokens never unlock drafts.

Create a token: `POST /api/v1/tokens { "name": "site", "scopes": ["content:read"] }` while signed in. The plaintext token is shown once.

## Routes

| Method | Path | Type kind | Success | Errors |
|---|---|---|---|---|
| GET | `/:slug` | collection | 200 `{ data: Item[], meta: { pagination, notices? } }` | 400, 401, 403, 404 (unknown slug), 429 |
| GET | `/:slug` | single | 200 `{ data: Item, meta: { notices? } }` | 400, 401, 403, 404 (unknown slug or nothing published), 429 |
| GET | `/:slug/:documentId` | collection | 200 `{ data: Item, meta: { notices? } }` | 400 (non-UUID), 401, 403, 404 (unknown, draft-only, deleted, or single-type slug), 429 |

**Removed**: `GET /:slug/:slug` (slug lookup). Use `filters[<uidField>][$eq]=<slug>` instead.

Unknown sub-paths return 404. The detail route accepts only `locale`, `fields` and `populate`; `filters`, `sort` or `pagination` there is a 400.

## Query parameters

| Param | Forms | Notes |
|---|---|---|
| `filters` | nested object | 21 operators + `$and`/`$or`/`$not` (spec FR-005/006) |
| `sort` | `a`, `a:desc`, `a:desc,b:asc`, `sort[0]=a:desc&sort[1]=b` | ≤ 5 keys |
| `pagination` | `[page]`+`[pageSize]` **or** `[start]`+`[limit]`, plus `[withCount]` | defaults `page=1,pageSize=25` / `start=0,limit=25`; max: `CONTENT_API_MAX_PAGE_SIZE` (default 100) |
| `fields` | `fields=a,b`, `fields[0]=a` | `id` and `documentId` always included |
| `locale` | `en` | active locale; defaults to the default locale |
| `populate` | `*`, `a`, `populate[0]=a`, nested object | accepted, **not expanded**; adds `meta.notices` |

Parsing: qs with depth 10 and arrayLimit 100 (research R-01).

## Item

```json
{
  "id": "5859056a-c7eb-458f-87aa-edf79c36047f",
  "documentId": "1ba4b42a-e2cf-4c17-969d-d46a8e8c4b90",
  "Label": "Finance",
  "Description": "Finance stories around the world.",
  "createdAt": "2026-12-25T16:30:58.988Z",
  "updatedAt": "2026-12-25T16:30:58.988Z",
  "publishedAt": "2026-12-25T16:31:09.624Z",
  "locale": "en"
}
```

## Pagination meta

- Page mode: `{ "page": 1, "pageSize": 25, "pageCount": 1, "total": 2 }`
- Offset mode: `{ "start": 0, "limit": 25, "total": 2 }`
- With `withCount=false`: `total` and `pageCount` are omitted.

## Error body (every non-2xx)

```json
{
  "data": null,
  "error": {
    "status": 400,
    "name": "ValidationError",
    "message": "Invalid filter operator \"$containz\"",
    "details": { "errors": [{ "path": ["filters", "Label", "$containz"], "message": "Unsupported operator" }] }
  }
}
```

`name` ∈ `ValidationError` (400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `RateLimitError` (429), `InternalServerError` (500). A 500 always has the message `"Internal Server Error"` and `details: {}`. No error body ever contains SQL, bind parameters or stack traces.

## Compatibility notes vs Strapi v5

- `id` is a UUID, not an integer.
- `populate` doesn't expand anything until Slice 10.
- `pagination[limit]=-1` is rejected (400).
- The negative operators `$ne`, `$nei`, `$notIn`, `$notContains` and `$notContainsi` also match documents where the field is missing or null (research R-05). `$not` likewise treats a missing value as "not matching".
- An API token is always required. There's no tokenless Public role yet (Slice 11).
- `status=draft` preview, per-type token scopes and per-token quotas arrive in Slice 11.
- Datetime comparisons are in UTC. A filter value without an offset (`2026-01-01`, `2026-01-01T10:00`) means UTC; `Z` and `±hh[:mm]` are honored. Stored content dates without an offset are read the same way (migration 0009). The result doesn't depend on the database session's TimeZone.

## Breaking change vs the pre-009 public API

- `GET /api/v1/public/:collectionSlug/:slug` (lookup by slug) is removed. Its replacement is `GET /api/v1/public/:slug?filters[slug][$eq]=<slug>`, taking `data[0]`. The second path segment is now a UUID `documentId`, and anything else gets 400.
- A token is now required (401 without one).
- Responses are flat Strapi items instead of `{ documentId, data: {…}, slug, … }`.
- Unknown parameters are rejected with 400 instead of being ignored.

## OpenAPI

`/api/v1/openapi.json` documents all three routes, with parameters, the `bearerAuth` security scheme, the item schema (generic `additionalProperties` for content fields) and the error schema. A coverage test fails if any mounted route is undocumented (FR-029, research R-16).
