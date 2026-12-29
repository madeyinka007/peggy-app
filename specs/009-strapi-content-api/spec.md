# Feature Specification: Strapi-Compatible Content API — Query Engine & Routes (Slice 9)

**Feature Branch**: `009-strapi-content-api`

**Created**: 2026-12-29

**Status**: Draft

**Input**: User description: "Slice 9 — Strapi-compatible Content API: query engine + routes. Replace the current public query path with a Strapi v5–compatible REST content API that frontends can consume: one query parser/validator (filters, sort, pagination, fields, locale; populate parsed but not resolved until slice 10) rejecting unknown operators/fields/params with 400; the full Strapi filter operator set with nested $and/$or/$not, type-aware comparisons, system-field filters and wildcard escaping; multi-field sort with a deterministic tiebreaker; page/pageSize and start/limit pagination with withCount, validation and a configurable cap; fields selection; collection list, get-by-documentId and single-type routes; Strapi v5 flat response shape and Strapi-shaped errors with no SQL leakage; fix the auth test script + test database so query tests run in CI."

## Background

The 2026-12-29 audit of the public API (`GET /api/v1/public/:collectionSlug`) found it partially implements filtering, sorting and pagination, and does not implement field selection, population or relations. Confirmed live defects: only 6 filter operators exist and unsupported ones silently behave as equality; Strapi's `pagination[page]` syntax is ignored; `sort[0]=…` and `page=0` return 500 errors that expose raw SQL; `pageSize=abc` bypasses the page-size cap; multi-field sort is silently wrong; there are zero automated tests for any query behavior, and the existing draft-leak tests never run because the package test script is a no-op.

This slice delivers the query half of Strapi parity, plus the access baseline the constitution requires of the public API (Bearer API tokens and the 100 req/min/IP public rate limit). Relations and `populate` (Slice 10) and fine-grained access control (Slice 11) build on it.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Frontend lists published content with Strapi-style filters (Priority: P1)

Ada builds a Next.js marketing site against Peggy. She copies a query from Strapi's documentation — `filters[$or][0][title][$containsi]=launch&filters[$or][1][views][$gte]=100` — and gets exactly the published articles that match, in the same flat item shape her Strapi code already expects (`data[i].title`, not `data[i].data.title`).

**Why this priority**: Filtering is the most-used query capability and the one with the most confirmed defects. A frontend cannot be built on silent wrong answers.

**Independent Test**: Seed published documents with known text, number, boolean and date values; issue one request per operator plus nested `$and`/`$or`/`$not` combinations; compare result sets against expected document IDs.

**Acceptance Scenarios**:

1. **Given** published documents, **When** a consumer filters with any supported operator, **Then** only matching published documents are returned.
2. **Given** a numeric field holding 9 and 10, **When** filtering `$gt: 9`, **Then** only the document with 10 is returned (numbers compare as numbers, not text).
3. **Given** a date field, **When** filtering `$between: [start, end]`, **Then** only documents in the range (inclusive) are returned.
4. **Given** nested `$or` inside `$and` inside `$not`, **When** queried, **Then** results match the boolean logic exactly.
5. **Given** a `$contains` value containing `%` or `_`, **When** queried, **Then** those characters match literally, not as wildcards.
6. **Given** `$contains` vs `$containsi`, **When** the stored value differs only in case, **Then** `$contains` does not match and `$containsi` does.
7. **Given** a filter on `documentId`, `createdAt`, `updatedAt` or `publishedAt`, **When** queried, **Then** the system field is filtered correctly.
8. **Given** draft-only documents, **When** any filter is applied, **Then** they never appear (draft-leak rule holds for every query).

---

### User Story 2 - Invalid queries fail loudly and safely (Priority: P1)

Ada mistypes `$containz` and gets a `400` saying the operator is unsupported, instead of an empty list she would debug for an hour. A bot sending `page=0` or `sort[0]=…` gets a clean `400` with no internal details, and the API stays up.

**Why this priority**: Silent wrong answers and SQL-leaking 500s are the two most damaging audit findings. Correct validation is a prerequisite for every other story.

**Independent Test**: A table of malformed queries (unknown operator, unknown field, unknown top-level parameter, invalid page values, malformed JSON-ish values, wrong value type for operator) each asserts status 400, the Strapi error shape, and absence of any SQL or stack text in the body.

**Acceptance Scenarios**:

1. **Given** an unknown operator, field, or top-level query parameter, **When** requested, **Then** 400 with `{ error: { status: 400, name: "ValidationError", message, details } }` naming the offending key.
2. **Given** `page` ≤ 0, `pageSize` ≤ 0, non-numeric pagination values, or `pageSize` above the maximum, **When** requested, **Then** 400 (never a 500, never a silent cap bypass).
3. **Given** an operator whose value has the wrong shape (e.g., `$in` with a non-list, `$between` without exactly two values, `$null` with a non-boolean), **When** requested, **Then** 400.
4. **Given** any unexpected server failure, **When** it occurs, **Then** the response is `{ error: { status: 500, name: "InternalServerError", message: "Internal Server Error" } }` with no SQL, parameters, or stack trace.

---

### User Story 3 - Frontend sorts and paginates like Strapi (Priority: P1)

Ada's blog index sorts by `publishedAt:desc,title:asc` and pages with `pagination[page]=2&pagination[pageSize]=10`; her infinite-scroll feed uses `pagination[start]=20&pagination[limit]=10`. Every page is stable: no item is repeated or skipped between pages.

**Why this priority**: Every list view needs sorting and paging; the Strapi syntax is currently ignored outright.

**Independent Test**: Seed 25 documents including ties on the sort key; walk every page in both pagination modes and assert the union equals the full set with no duplicates, in the expected order.

**Acceptance Scenarios**:

1. **Given** `sort=a:desc,b:asc` or `sort[0]=a:desc&sort[1]=b:asc`, **When** queried, **Then** results are ordered by `a` descending then `b` ascending.
2. **Given** a numeric or date field, **When** sorted, **Then** ordering is by value, not by text.
3. **Given** ties on all requested sort keys, **When** paging, **Then** a deterministic tiebreaker keeps ordering stable across requests.
4. **Given** `pagination[page]`/`[pageSize]`, **When** queried, **Then** `meta.pagination` is `{ page, pageSize, pageCount, total }`.
5. **Given** `pagination[start]`/`[limit]`, **When** queried, **Then** `meta.pagination` is `{ start, limit, total }`.
6. **Given** `pagination[withCount]=false`, **When** queried, **Then** `total` (and `pageCount`) are omitted.
7. **Given** both page-based and offset-based parameters in one request, **When** queried, **Then** 400.

---

### User Story 4 - Frontend fetches one document or a single type (Priority: P2)

Ada's article page fetches `GET …/articles/:documentId`; her homepage fetches the `homepage` single type and receives one object, not a list.

**Why this priority**: Detail pages and singletons are core frontend needs; today only slug lookup exists and single types are served as lists.

**Independent Test**: Request a published document by `documentId`, a draft-only one, a deleted one and an unknown one; request a single type with and without published content.

**Acceptance Scenarios**:

1. **Given** a published document, **When** requested by `documentId`, **Then** `{ data: { …flat item }, meta: {} }`.
2. **Given** a draft-only, soft-deleted, or unknown document, **When** requested, **Then** 404 in the Strapi error shape (indistinguishable from each other).
3. **Given** a single type with published content, **When** its endpoint is requested, **Then** `data` is one object.
4. **Given** a single type with no published content, **When** requested, **Then** 404.
5. **Given** a collection type requested via the single-type form, or vice versa, **When** requested, **Then** the API responds per the content type's kind (list for collections, object for singles) — no mismatched shapes.
6. **Given** a non-UUID `documentId`, **When** requested, **Then** 400, not 500.

---

### User Story 5 - Frontend requests only the fields it needs (Priority: P2)

Ada's article cards request `fields[0]=title&fields[1]=excerpt` and receive only those plus the identity fields, keeping payloads small.

**Why this priority**: Payload size matters for frontends on mobile; simple to deliver once the parser exists.

**Independent Test**: Request with a `fields` list and assert each item has exactly the selected fields plus `id` and `documentId`; request an unknown field and assert 400.

**Acceptance Scenarios**:

1. **Given** `fields[0]=title`, **When** queried, **Then** each item contains `id`, `documentId` and `title` only.
2. **Given** `fields` naming a system field (`createdAt`, `publishedAt`, `locale`, …), **When** queried, **Then** that system field is included.
3. **Given** `fields` naming an unknown field, **When** queried, **Then** 400.
4. **Given** no `fields` parameter, **When** queried, **Then** all non-relation fields and system fields are returned.

---

### User Story 6 - Query behavior is guarded by tests that run in CI (Priority: P2)

Every operator, sort, pagination and error case above is covered by automated tests that actually execute in CI against a real database, and the existing draft-leak fixture runs as the hard gate the constitution requires.

**Why this priority**: The audit found task checkboxes marked "verified" with no executable tests behind them. Without this story, every other story can silently regress.

**Independent Test**: Running the repository's standard test command executes the query and draft-leak suites against a dedicated test database and fails if any case fails.

**Acceptance Scenarios**:

1. **Given** a fresh checkout with the dev database running, **When** the standard test command runs, **Then** the query and draft-leak suites execute (not skipped, not echoed away).
2. **Given** the CI pipeline, **When** a PR is opened, **Then** the same suites run against a disposable database and gate the merge.
3. **Given** the filter compiler, **When** coverage is measured, **Then** branch coverage is ≥ 80%.

### User Story 7 - Only token holders can read content, at a bounded rate (Priority: P1)

Ada creates a read-only API token (`pk_…` with the `content:read` scope) in the admin and sends it as `Authorization: Bearer <token>` from her frontend. Requests without a valid token are refused. A scraper hammering the API from one IP is throttled.

**Why this priority**: The constitution requires Bearer tokens for the public API and a 100 req/min/IP public rate limit (§VI, non-negotiable). Today the public API is open and unthrottled. Every other story's routes inherit this gate.

**Independent Test**: Against the list route, check: no token, malformed header, unknown token, revoked token, token whose owner is deactivated, token without `content:read`, and a valid token. Then send 101 requests in one minute from one IP.

**Acceptance Scenarios**:

1. **Given** no `Authorization` header, a non-Bearer header, or an unknown or revoked token, **When** any content-API route is called, **Then** 401 `UnauthorizedError` with an identical body in every case (no hint about which check failed).
2. **Given** a valid token whose owner user is deactivated, **When** called, **Then** 401, the same as an unknown token.
3. **Given** a valid token without the `content:read` scope, **When** called, **Then** 403 `ForbiddenError`.
4. **Given** a valid `pk_` or `sk_` token with `content:read`, **When** called, **Then** the request proceeds and only published content is returned (draft-leak rule unchanged: a valid token never unlocks drafts).
5. **Given** 100 requests from one IP within a minute, **When** the 101st arrives, **Then** 429 `RateLimitError`, checked before token validation, so token guessing is throttled too.
6. **Given** a token used successfully, **When** inspected in the admin, **Then** its last-used time is updated.

### Edge Cases

- **Empty `$in` / `$notIn`**: `$in: []` matches nothing; `$notIn: []` matches everything (never "filter dropped").
- **Missing value vs `null`**: `$null: true` matches documents where the field is absent or `null`; `$notNull: true` the inverse.
- **Type mismatch**: a non-numeric value compared to a number field, or a non-date value to a date field, is a 400, not a 500.
- **Stored keys with no field definition** (e.g., a field renamed after old documents were published): the key is omitted from items, and filtering, sorting or selecting it is a 400. "Active schema" means every field row of the content type. Field removal currently keeps the row (see Assumptions), so a "removed" field is still part of the active schema.
- **Locale**: an unknown or inactive locale is a 400; omitting `locale` uses the default locale.
- **Repeated / conflicting parameters**: `sort` given as both string and array, or page and offset pagination combined, is a 400.
- **Deep nesting abuse**: logical operator nesting beyond a fixed depth, or more than a fixed number of filter conditions, is a 400 (protects the database).
- **Large offsets**: `start` beyond the total returns an empty `data` with correct `total`, not an error.
- **`populate` sent by Strapi-style client code** before Slice 10: accepted, not expanded, and flagged in `meta.notices` (FR-019).
- **Unknown collection slug**: 404 in the Strapi error shape.

## Requirements *(mandatory)*

### Functional Requirements

**Query parsing & validation**

- **FR-001**: The content API MUST parse query strings using Strapi's bracket syntax (nested objects and arrays), so any query written for Strapi v5's REST API using supported features is accepted unchanged.
- **FR-002**: The API MUST accept only the top-level parameters `filters`, `sort`, `pagination`, `fields`, `locale` and `populate`; any other parameter MUST return 400 naming it.
- **FR-003**: Every filter key MUST be either a field defined on the content type's active schema, a supported system field, or a supported operator; anything else MUST return 400 naming it.
- **FR-004**: Logical nesting depth and total condition count MUST be bounded (defaults: depth 5, 50 conditions); exceeding either MUST return 400.

**Filtering**

- **FR-005**: The API MUST support the operators `$eq`, `$eqi`, `$ne`, `$nei`, `$lt`, `$lte`, `$gt`, `$gte`, `$in`, `$notIn`, `$contains`, `$notContains`, `$containsi`, `$notContainsi`, `$startsWith`, `$startsWithi`, `$endsWith`, `$endsWithi`, `$null`, `$notNull`, `$between`, with Strapi's semantics (operators without an `i` suffix are case-sensitive), except for these documented differences: the negative operators `$ne`, `$nei`, `$notIn`, `$notContains` and `$notContainsi` also match documents where the field is missing or null, and `$not` treats a missing value as "not matching" (so `$not` of a comparison includes documents without the field).
- **FR-006**: The API MUST support `$and`, `$or` and `$not`, nestable at any position within the depth limit.
- **FR-007**: A bare value MUST be treated as `$eq`.
- **FR-008**: Comparisons MUST use the field's registry type: numeric types compare numerically, date/datetime/time chronologically, booleans as booleans, text-like types as text.
- **FR-009**: Values that cannot be interpreted as the field's type for the given operator MUST return 400.
- **FR-010**: Wildcard characters in string-matching operators MUST match literally.
- **FR-011**: The system fields `documentId`, `createdAt`, `updatedAt`, `publishedAt` and `locale` MUST be filterable and sortable.
- **FR-012**: Fields of type relation, media, component, dynamic zone and JSON MUST NOT be filterable in this slice; filtering on them MUST return 400 stating the field type is not filterable (relation filtering arrives in Slice 10).

**Sorting**

- **FR-013**: The API MUST accept `sort` as a single `field[:asc|desc]`, a comma-separated list, or an array, applying keys in order; direction defaults to ascending.
- **FR-014**: Sorting MUST be type-aware per FR-008 and MUST always end with a deterministic tiebreaker so identical requests return identical order. Fields of type relation, media, component, dynamic zone, JSON, rich text and markdown MUST NOT be sortable (400). Missing values sort last in both directions.
- **FR-015**: Without `sort`, results MUST use a documented default order (default: `createdAt:asc`, then tiebreaker).

**Pagination**

- **FR-016**: The API MUST support page-based (`pagination[page]`, `pagination[pageSize]`) and offset-based (`pagination[start]`, `pagination[limit]`) pagination, mutually exclusive per request. Defaults: page mode `page=1, pageSize=25`; offset mode `start=0, limit=25`. Giving only one parameter of a mode applies that mode's default for the other.
- **FR-017**: `meta.pagination` MUST be `{ page, pageSize, pageCount, total }` for page mode and `{ start, limit, total }` for offset mode; `pagination[withCount]=false` MUST omit `total` and `pageCount`.
- **FR-018**: Page size / limit MUST be validated as positive integers no greater than a configurable maximum (default 100); invalid values MUST return 400.

**Population (placeholder until Slice 10)**

- **FR-019**: A `populate` parameter MUST be accepted in any Strapi form (`*`, array, nested object) and syntax-checked (malformed → 400), but MUST NOT expand anything in this slice. When present, the response MUST include `meta.notices` stating that population is not yet supported, so the behavior is not silent. Slice 10 replaces this with real population without changing the parameter's syntax.

**Field selection**

- **FR-020**: `fields` (array or comma-separated) MUST restrict each item to the named fields plus `id` and `documentId`; unknown fields MUST return 400.

**Routes & response shape**

- **FR-021**: The content API MUST replace the current endpoints in place under `/api/v1/public/{collectionSlug}`, providing: list (collection types), `/api/v1/public/{collectionSlug}/{documentId}` (collection types), and `/api/v1/public/{collectionSlug}` returning one object (single types).
- **FR-022**: Collection list responses MUST be `{ data: [item, …], meta: { pagination } }`; single-document and single-type responses MUST be `{ data: item, meta: {} }`.
- **FR-023**: Each item MUST be flat: `id`, `documentId`, every content field at the top level, plus `createdAt`, `updatedAt`, `publishedAt` and `locale`. Content field names MUST NOT collide with these system names (already enforced by the registry's reserved names).
- **FR-024**: Only published, non-deleted documents in the requested locale MUST ever be returned (draft-leak rule), for every route and every combination of parameters.
- **FR-025**: The slug lookup route (`/{collectionSlug}/{slug}`) MUST be removed or replaced by filtering on the slug field (`filters[slug][$eq]=…`), with no route ambiguity against `/{collectionSlug}/{documentId}`.

**Errors**

- **FR-026**: All error responses from the content API MUST use `{ error: { status, name, message, details } }`, with `name` one of `ValidationError` (400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `RateLimitError` (429), `InternalServerError` (500).
- **FR-027**: No error response may contain SQL text, query parameters, stack traces, or internal identifiers beyond those the client sent.

**Testing & tooling**

- **FR-028**: The repository's standard test command MUST execute the query-engine and draft-leak suites against a dedicated test database, locally and in CI.
- **FR-029**: The content API routes MUST be documented in the OpenAPI document with their query parameters, Bearer security scheme and response shapes, and an automated check MUST fail if any mounted route is missing from the OpenAPI document (constitution VII).

**Access**

- **FR-030**: Every content-API route MUST require `Authorization: Bearer <token>` naming an existing, non-revoked API token (`pk_` or `sk_` prefix) whose owner is active. Otherwise it MUST return 401 `UnauthorizedError` with one fixed body regardless of which check failed.
- **FR-031**: The token MUST carry the `content:read` scope; otherwise 403 `ForbiddenError`. A token never widens what is returned: published content only (FR-024).
- **FR-032**: The content API MUST be rate limited to 100 requests per minute per client IP, with counters in the shared database store (never process memory), checked before token validation; over the limit, 429 `RateLimitError` with a `Retry-After` header.
- **FR-033**: Successful token use MUST update the token's last-used time.

### Key Entities

- **Content API query**: the validated, typed representation of one request — filter tree, sort keys, pagination mode and values, selected fields, locale. Produced once by the parser; consumed by the query engine. Never contains unvalidated keys.
- **Filter condition**: a field (content or system), an operator, and a typed value; combined into a tree by `$and` / `$or` / `$not`.
- **Content item (response)**: the flat representation of one published document version in one locale.
- **Pagination meta**: page-mode or offset-mode summary returned with lists.
- **Content API error**: status, name, human-readable message, and structured details (e.g., the offending key path).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-901**: 100% of the 21 filter operators and 3 logical operators have passing automated tests, including at least one type-aware case (number, date, boolean, text) per comparison operator.
- **SC-902**: A recorded suite of at least 15 query examples taken from Strapi v5's REST API documentation (limited to features in scope), each with its expected result written down for a fixed seed dataset, passes in full. Expected results follow Strapi's documented behavior, except for the differences listed in the content-API contract (UUID `id`, negative-operator and `$not` missing-value handling, `populate` not expanded, `limit=-1` rejected).
- **SC-903**: Every malformed query in the audit's defect list (unknown operator, `sort[0]`, `page=0`, `pageSize=abc`, multi-field sort, Strapi pagination syntax) now returns either the correct result or a 400 — zero 500s, zero silent wrong answers.
- **SC-904**: Zero error responses contain SQL, parameter values, or stack traces, verified by a test that scans every error-case response body.
- **SC-905**: Walking every page of a 25-document result set with ties, in both pagination modes, returns each document exactly once.
- **SC-906**: The draft-leak fixture (valid public `content:read` token × draft-only content → 0 rows / 404) passes for every route and is executed (not skipped) on every CI run.
- **SC-909**: 100% of the access cases in User Story 7 (missing, malformed, unknown, revoked, deactivated-owner, wrong-scope and valid tokens; the 101st request in a minute) return the specified status, verified by automated tests.
- **SC-907**: Filter compiler branch coverage ≥ 80%.
- **SC-908**: A list request for one page of 25 items over 1,000 published documents responds in under 300 ms on the local dev stack.

## Clarifications

### Session 2026-12-29

- Q: Until Slice 10, how is `populate` handled? → A: Accepted in any Strapi form and syntax-checked, but nothing is expanded; `meta.notices` flags it (FR-019).
- Q: Where does the content API live? → A: In place at `/api/v1/public/{collectionSlug}`, replacing the current endpoints (FR-021).
- Q: (from `/speckit-analyze`) Should the public API stay open until Slice 11, despite constitution §VI requiring Bearer tokens? → A: No. Require tokens now: `content:read` scope plus the 100 req/min/IP limit (User Story 7, FR-030 to FR-033).

## Out of Scope

- Relation storage, `populate` resolution, media object expansion, filtering on relation fields (Slice 10).
- Public-role (tokenless) access, per-content-type token scopes, per-token rate limits and quotas, token expiry, private fields, `status=draft` preview (Slice 11).
- Fixing `deleteField`, which keeps the field row and only touches its timestamp despite its "deprecate" comment. Tracked as a follow-up; this slice treats every field row as active.
- Write operations (create/update/delete) through the content API; the admin document API is unchanged.
- GraphQL.
- Changes to the admin SPA (it uses the admin document API, not the content API).

## Assumptions

- **Endpoint naming**: content types have a single `collectionSlug` (no separate singular/plural names). The slug is used for both collection and single-type endpoints; the type's `kind` decides list vs object.
- **`id` value**: `id` is Peggy's internal document row identifier (UUID). Unlike Strapi it is not an integer; clients should treat it as opaque and use `documentId` as the stable public identifier.
- **Timestamps**: `createdAt` is when the document was created; `updatedAt` is when the currently published version was created; `publishedAt` is when the current version was published.
- **Breaking access change**: the content API stops being open. Every consumer needs an API token. Tokens are created through the existing token endpoints and admin settings, and no new admin UI is needed. No external consumer exists yet.
- **Browser use**: a `pk_` token with only `content:read` is treated as safe to embed in a frontend bundle (it exposes only published content), as with Strapi's read-only tokens. `sk_` tokens are for server-side use.
- **Rate limit store failure**: if the rate-limit store errors, the request is allowed and the error logged (fail-open), matching the existing auth limiter.
- **Layering**: the new routes go through the Query Engine and services; they do not open their own database clients (fixes the current public handlers, which violate P-01).
- **Breaking change accepted**: the existing public response shape (`data[i].data.*`, `meta.pagination.totalPages`) changes to Strapi's shape. No external consumer depends on it yet.
- **Test database**: a `peggy_test` database on the local dev Postgres and a disposable Postgres service in CI.
