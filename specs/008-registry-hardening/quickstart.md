# Quickstart: Registry Hardening (Slice 8)

**Date**: 2026-11-08 | **Spec**: [spec.md](./spec.md)

Validates the slice against a live API. Prerequisites: API running locally with Postgres; super-admin session cookie in `$J`.

## 1. updateField parity (SC-801)

1. Create type + field. `PUT .../fields/:id {"name":"id"}` → 422 `Reserved field name: id`, field unchanged.
2. `PUT .../fields/:id {"fieldType":"nonsense"}` → 422 `Invalid field type: nonsense`, unchanged.
3. `PUT .../fields/:id {"label":"Ok"}` → 200, label updated.

## 2. UUID validation (SC-802)

1. `PUT /content-types/ct-x/fields/f-x {}` → 400 (not 500), API still up (`GET /content-types` → 200 after).
2. Repeat with `f-x` in every registry id position (type PUT/DELETE, component PUT/DELETE + field routes).
3. Well-formed unknown UUID → 404 as before.

## 3. Owner scoping (SC-803)

1. Create types A and B with one field each. `PUT /content-types/A/fields/<B-field-id>` → 404; B's field unchanged via GET.
2. Same across component scoping (component field under type URL and vice versa).
3. Legit owner URL → 200/204 + version bump as before.

## 4. Force removal (SC-804)

1. `grep -rn "_force\|force" packages/auth/src/content-types.ts apps/api/src/routes/content-types.ts` → no hits.
2. Type with documents → 409 with and without `?force=true`; type without → 204.

## Recording results

Append pass/fail per SC-801…SC-804 to research.md under `## Verify-Live Results (date)`.
