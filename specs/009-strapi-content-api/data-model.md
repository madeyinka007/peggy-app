# Data Model: Strapi-Compatible Content API (Slice 9)

No new tables or columns. Content stays in `documents` / `document_locales` / `document_versions` (Principle II). The one migration adds two pure SQL helper functions (research R-04).

## Migration `0008_content_query_fns.sql`

| Object | Signature | Behavior |
|---|---|---|
| `peggy_try_timestamptz` | `(text) → timestamptz`, `IMMUTABLE`, `PARALLEL SAFE` | Cast or NULL on failure |
| `peggy_try_time` | `(text) → time`, `IMMUTABLE`, `PARALLEL SAFE` | Cast or NULL on failure |

## Domain types (`packages/domain/src/content-query/`)

These are in-memory only and never persisted.

### SchemaDescriptor (input to the parser)
- `slug: string`, `kind: "collection" | "single"`, `isLocalized: boolean`
- `fields: Record<string, RegistryFieldType>`: every `content_fields` row of the content type ("active schema"; field deletion currently keeps the row, see spec Out of Scope)
- `limits: { maxPageSize: number; maxDepth: 5; maxConditions: 50; maxSortKeys: 5; maxInValues: 100 }`
- `locales: { codes: string[]; default: string }`: active locales only

### ContentQuery (parser output)
- `filter: FilterNode | null`
- `sort: SortKey[]`: never empty after defaults (`createdAt:asc`); the tiebreaker is added by the SQL layer
- `pagination: { mode: "page"; page; pageSize; withCount } | { mode: "offset"; start; limit; withCount }`
- `fields: string[] | null`: null means all
- `locale: string`: resolved; default applied
- `populateRequested: boolean`

### FilterNode
- `{ kind: "and" | "or"; children: FilterNode[] }`
- `{ kind: "not"; child: FilterNode }`
- `{ kind: "leaf"; field: FieldRef; op: Operator; value: TypedValue }`

`FieldRef` = `{ source: "content"; name; type } | { source: "system"; name: SystemField }`

`Operator`: the 21 Strapi operators (spec FR-005).

`TypedValue`: `number | boolean | string | Date | null | TypedValue[]`, already coerced to the field's type.

### SortKey
`{ field: FieldRef; direction: "asc" | "desc" }`

### ValidationIssue / ContentApiError
- `ValidationIssue`: `{ path: string[]; message: string }`, e.g. `path: ["filters","$or","1","title","$containz"]`
- `ContentApiError`: `{ status: 400 | 401 | 403 | 404 | 429 | 500; name: "ValidationError" | "UnauthorizedError" | "ForbiddenError" | "NotFoundError" | "RateLimitError" | "InternalServerError"; message: string; details: { errors?: ValidationIssue[] } }`

### ContentApiPrincipal (service-side, not domain)
- `{ tokenId: string; userId: string; prefix: "pk_" | "sk_"; scopes: string[] }`, resolved by `authenticateContentRequest` (research R-14). Requires `scopes` ∋ `content:read`.

## Validation rules (summary; full matrix in research R-05..R-09)

| Rule | Error |
|---|---|
| Top-level key ∉ {filters, sort, pagination, fields, locale, populate} | 400 naming key |
| Filter key not a content field, system field, or operator | 400 |
| Operator not allowed for the field's type (e.g., `$gt` on boolean, `$contains` on number, any op on relation/media/component/dynamiczone/json) | 400 |
| Value not coercible to the field type, or wrong arity (`$between` ≠ 2, `$in` non-array) | 400 |
| Depth > 5, conditions > 50, `$in` > 100 values, sort keys > 5 | 400 |
| Page and offset pagination mixed; non-integer or out-of-range values | 400 |
| `fields` names unknown or non-selectable field | 400 |
| `locale` not an active locale | 400 |
| `documentId` path param not a UUID | 400 |

## Row → item mapping (service)

Source row: `documents` ⋈ `document_locales` (published pointer NOT NULL, locale = q.locale) ⋈ `document_versions` (published version), `documents.deleted_at IS NULL`, `content_type_id` = type.

Item = `{ id, documentId, ...data, createdAt, updatedAt, publishedAt, locale }` (system mapping: research R-06). If `fields` is given, the item keeps only those keys plus `id` and `documentId`. If `data` holds keys with no matching field row, they are dropped from the response.
