# Contract: Content API (public, read-only) — Slice 9

Base: `/api/v1/public`. No authentication in this slice. Only published, non-deleted content is ever returned.

## Routes

| Method | Path | Type kind | Success | Errors |
|---|---|---|---|---|
| GET | `/:slug` | collection | 200 `{ data: Item[], meta: { pagination, notices? } }` | 400, 404 (unknown slug) |
| GET | `/:slug` | single | 200 `{ data: Item, meta: { notices? } }` | 400, 404 (unknown slug or nothing published) |
| GET | `/:slug/:documentId` | collection | 200 `{ data: Item, meta: { notices? } }` | 400 (non-UUID), 404 (unknown, draft-only, deleted, or single-type slug) |

**Removed**: `GET /:slug/:slug` (slug lookup). Use `filters[<uidField>][$eq]=<slug>` instead.

Unknown sub-paths return 404. The detail route accepts only `locale`, `fields` and `populate`; `filters`, `sort` or `pagination` there is a 400.

## Query parameters

| Param | Forms | Notes |
|---|---|---|
| `filters` | nested object | 21 operators + `$and`/`$or`/`$not` (spec FR-005/006) |
| `sort` | `a`, `a:desc`, `a:desc,b:asc`, `sort[0]=a:desc&sort[1]=b` | ≤ 5 keys |
| `pagination` | `[page]`+`[pageSize]` **or** `[start]`+`[limit]`, plus `[withCount]` | max page size: `CONTENT_API_MAX_PAGE_SIZE` (default 100) |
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

`name` ∈ `ValidationError` (400), `NotFoundError` (404), `InternalServerError` (500). A 500 always has the message `"Internal Server Error"` and `details: {}`. No error body ever contains SQL, bind parameters or stack traces.

## Compatibility notes vs Strapi v5

- `id` is a UUID, not an integer.
- `populate` doesn't expand anything until Slice 10.
- `pagination[limit]=-1` is rejected (400).
- `$ne` and `$nei` also match documents where the field is missing or null (research R-05).
- `status=draft` preview and API-token or role access arrive in Slice 11.

## OpenAPI

`/api/v1/openapi.json` documents all three routes, with parameters, the item schema (generic `additionalProperties` for content fields) and the error schema (FR-029).
