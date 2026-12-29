/**
 * Content API SQL emitter (Slice 9, research R-04/R-05/R-07). Compiles the
 * pure ContentQuery AST from @peggy/domain into Drizzle `sql` fragments.
 *
 * Safety: field names and all values are bound parameters; operators and
 * casts are fixed strings chosen from the AST, never from client input.
 */
import { sql, type SQL } from "drizzle-orm";
import { documents, documentLocales, documentVersions } from "@peggy/db";
import type { FieldRef, FilterNode, Pagination, SortKey, TypedScalar, ValueKind } from "@peggy/domain";

/**
 * Typed value expression for a field (content JSONB key or system column).
 * System timestamps are `timestamp without time zone` holding UTC (drizzle
 * writes toISOString() and reads them as +0000), so they are anchored with
 * AT TIME ZONE 'UTC', never cast via the session TimeZone.
 */
export function fieldExpr(field: FieldRef, kind: ValueKind): SQL {
  if (field.source === "system") {
    switch (field.name) {
      case "id": return sql`${documents.id}`;
      case "documentId": return sql`${documents.documentId}`;
      case "createdAt": return sql`(${documents.createdAt} AT TIME ZONE 'UTC')`;
      case "updatedAt": return sql`(${documentVersions.createdAt} AT TIME ZONE 'UTC')`;
      case "publishedAt": return sql`(${documentLocales.publishedAt} AT TIME ZONE 'UTC')`;
      case "locale": return sql`${documentLocales.locale}`;
    }
  }
  const key = sql`${field.name}::text`;
  switch (kind) {
    case "number":
      return sql`(CASE WHEN jsonb_typeof(${documentVersions.data} -> ${key}) = 'number' THEN (${documentVersions.data} ->> ${key})::numeric END)`;
    case "boolean":
      return sql`(CASE WHEN jsonb_typeof(${documentVersions.data} -> ${key}) = 'boolean' THEN (${documentVersions.data} ->> ${key})::boolean END)`;
    case "datetime":
      return sql`peggy_try_timestamptz(${documentVersions.data} ->> ${key})`;
    case "time":
      return sql`peggy_try_time(${documentVersions.data} ->> ${key})`;
    case "uuid":
    case "text":
      return sql`(${documentVersions.data} ->> ${key})`;
  }
}

/** Raw presence expression: NULL when the key is absent or JSON null. */
function presenceExpr(field: FieldRef, kind: ValueKind): SQL {
  if (field.source === "system") return fieldExpr(field, kind);
  return sql`(${documentVersions.data} ->> ${sql`${field.name}::text`})`;
}

function bind(v: TypedScalar, kind: ValueKind): SQL {
  const s = v instanceof Date ? v.toISOString() : v;
  switch (kind) {
    case "number": return sql`${s}::numeric`;
    case "boolean": return sql`${s}::boolean`;
    // Same parser as stored values: no offset means UTC (migration 0009).
    case "datetime": return sql`peggy_try_timestamptz(${s}::text)`;
    case "time": return sql`${s}::time`;
    case "uuid": return sql`${s}::uuid`;
    case "text": return sql`${s}::text`;
  }
}

/** Escape LIKE metacharacters so they match literally (FR-010). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const ESCAPE = sql.raw(`ESCAPE '\\'`);

function like(x: SQL, pattern: string, ci: boolean): SQL {
  return ci ? sql`${x} ILIKE ${pattern} ${ESCAPE}` : sql`${x} LIKE ${pattern} ${ESCAPE}`;
}

function list(values: TypedScalar[], kind: ValueKind): SQL {
  return sql.join(values.map((v) => bind(v, kind)), sql`, `);
}

/**
 * Negative operators ($ne, $nei, $notIn, $notContains, $notContainsi) also
 * match documents where the field is missing or null (FR-005 documented
 * difference): "not equal to X" includes "has no value".
 */
function orMissing(x: SQL, pred: SQL): SQL {
  return sql`(${x} IS NULL OR ${pred})`;
}

function leafSql(node: Extract<FilterNode, { kind: "leaf" }>): SQL {
  const { field, valueKind: kind, op, value } = node;
  const x = fieldExpr(field, kind);
  const scalar = value as TypedScalar;
  const text = typeof value === "string" ? value : String(value);
  switch (op) {
    case "$eq": return sql`${x} = ${bind(scalar, kind)}`;
    case "$ne": return sql`${x} IS DISTINCT FROM ${bind(scalar, kind)}`;
    case "$eqi": return sql`lower(${x}) = lower(${bind(scalar, kind)})`;
    case "$nei": return sql`lower(${x}) IS DISTINCT FROM lower(${bind(scalar, kind)})`;
    case "$lt": return sql`${x} < ${bind(scalar, kind)}`;
    case "$lte": return sql`${x} <= ${bind(scalar, kind)}`;
    case "$gt": return sql`${x} > ${bind(scalar, kind)}`;
    case "$gte": return sql`${x} >= ${bind(scalar, kind)}`;
    case "$between": {
      const [a, b] = value as TypedScalar[];
      return sql`(${x} >= ${bind(a ?? null, kind)} AND ${x} <= ${bind(b ?? null, kind)})`;
    }
    case "$in": {
      const vs = value as TypedScalar[];
      return vs.length === 0 ? sql`FALSE` : sql`${x} IN (${list(vs, kind)})`;
    }
    case "$notIn": {
      const vs = value as TypedScalar[];
      return vs.length === 0 ? sql`TRUE` : orMissing(x, sql`${x} NOT IN (${list(vs, kind)})`);
    }
    case "$contains": return like(x, `%${escapeLike(text)}%`, false);
    case "$containsi": return like(x, `%${escapeLike(text)}%`, true);
    case "$notContains": return orMissing(x, sql`NOT (${like(x, `%${escapeLike(text)}%`, false)})`);
    case "$notContainsi": return orMissing(x, sql`NOT (${like(x, `%${escapeLike(text)}%`, true)})`);
    case "$startsWith": return like(x, `${escapeLike(text)}%`, false);
    case "$startsWithi": return like(x, `${escapeLike(text)}%`, true);
    case "$endsWith": return like(x, `%${escapeLike(text)}`, false);
    case "$endsWithi": return like(x, `%${escapeLike(text)}`, true);
    case "$null": {
      const p = presenceExpr(field, kind);
      return value === true ? sql`${p} IS NULL` : sql`${p} IS NOT NULL`;
    }
    case "$notNull": {
      const p = presenceExpr(field, kind);
      return value === true ? sql`${p} IS NOT NULL` : sql`${p} IS NULL`;
    }
  }
}

/**
 * Compile a filter tree. Leaves are wrapped in COALESCE(…, false) so SQL
 * NULLs never leak three-valued logic into $not / $or (research R-05).
 */
export function filterSql(node: FilterNode): SQL {
  switch (node.kind) {
    case "leaf": return sql`COALESCE(${leafSql(node)}, false)`;
    case "not": return sql`NOT (${filterSql(node.child)})`;
    case "and": return sql`(${sql.join(node.children.map(filterSql), sql` AND `)})`;
    case "or": return sql`(${sql.join(node.children.map(filterSql), sql` OR `)})`;
  }
}

/** ORDER BY: requested keys (typed, NULLS LAST) + documents.id tiebreaker. */
export function orderBySql(keys: SortKey[]): SQL {
  const parts = keys.map((k) => {
    const x = fieldExpr(k.field, k.valueKind);
    return k.direction === "desc" ? sql`${x} DESC NULLS LAST` : sql`${x} ASC NULLS LAST`;
  });
  parts.push(sql`${documents.id} ASC`);
  return sql.join(parts, sql`, `);
}

export function pageWindow(p: Pagination): { limit: number; offset: number } {
  if (p.mode === "offset") return { limit: p.limit, offset: p.start };
  return { limit: p.pageSize, offset: (p.page - 1) * p.pageSize };
}

/**
 * Published-rows predicate (FR-024 draft-leak rule). Every content-API
 * query MUST include it; it is used with the join in content-api.ts.
 */
export function publishedWhere(contentTypeId: string, locale: string): SQL {
  return sql`${documents.contentTypeId} = ${contentTypeId}
    AND ${documents.deletedAt} IS NULL
    AND ${documentLocales.publishedVersionId} IS NOT NULL
    AND ${documentLocales.locale} = ${locale}`;
}
