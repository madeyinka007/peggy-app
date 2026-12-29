/**
 * Content API service (Slice 9): Strapi v5–compatible, read-only, published
 * content only. The DB handle is injected once at boot (initContentApi) —
 * no per-call pools (research R-03), no DB access from the router (P-01).
 */
import type { drizzle } from "drizzle-orm/node-postgres";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import {
  apiTokens, contentFields, contentTypes, documentLocales, documentVersions, documents, locales, user,
} from "@peggy/db";
import {
  DEFAULT_LIMITS, forbidden, notFound, unauthorized,
  type ContentQuery, type SchemaDescriptor,
} from "@peggy/domain";
import { filterSql, orderBySql, pageWindow, publishedWhere } from "./content-query-sql.js";
import { hashToken } from "./tokens.js";

type Db = ReturnType<typeof drizzle>;

interface ContentApiState {
  db: Db;
  maxPageSize: number;
  onError?: (message: string, err: unknown) => void;
}

let state: ContentApiState | null = null;

export function initContentApi(db: unknown, opts: { maxPageSize?: number; onError?: (message: string, err: unknown) => void } = {}): void {
  state = { db: db as Db, maxPageSize: opts.maxPageSize ?? 100, ...(opts.onError ? { onError: opts.onError } : {}) };
}

function s(): ContentApiState {
  if (!state) throw new Error("content API not initialised (call initContentApi at boot)");
  return state;
}

export const POPULATE_NOTICE = "populate is not yet supported; relations and media are returned unexpanded";

// ---------------------------------------------------------------------------
// Access (FR-030, FR-031, FR-033; research R-14)
// ---------------------------------------------------------------------------

const TOKEN_HEADER_RE = /^Bearer ((?:pk_|sk_)[0-9a-f]{64})$/;
export const CONTENT_READ_SCOPE = "content:read";

export interface ContentApiPrincipal {
  tokenId: string;
  userId: string;
  prefix: "pk_" | "sk_";
  scopes: string[];
}

/**
 * Resolve the Bearer token on a content-API request. Every failure other
 * than a missing scope is the same UnauthorizedError, so callers cannot
 * tell which check failed. Session cookies are never consulted.
 */
export async function authenticateContentRequest(authorization: string | undefined): Promise<ContentApiPrincipal> {
  const m = TOKEN_HEADER_RE.exec(authorization ?? "");
  if (!m || !m[1]) throw unauthorized();
  const { db, onError } = s();
  const [row] = await db
    .select({ id: apiTokens.id, userId: apiTokens.userId, prefix: apiTokens.prefix, scopes: apiTokens.scopes })
    .from(apiTokens)
    .innerJoin(user, eq(user.id, apiTokens.userId))
    .where(and(
      eq(apiTokens.hashedToken, hashToken(m[1])),
      sql`${apiTokens.revokedAt} IS NULL`,
      eq(user.isActive, true),
    ))
    .limit(1);
  if (!row) throw unauthorized();
  if (!row.scopes.includes(CONTENT_READ_SCOPE)) throw forbidden(`Token lacks the ${CONTENT_READ_SCOPE} scope`);
  // Fire-and-forget: a failed timestamp update must not fail the read.
  void db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id))
    .catch((err: unknown) => onError?.("content-api: failed to update token last_used_at", err));
  return { tokenId: row.id, userId: row.userId, prefix: row.prefix as "pk_" | "sk_", scopes: row.scopes };
}

// ---------------------------------------------------------------------------
// Schema resolution
// ---------------------------------------------------------------------------

export interface ResolvedSchema extends SchemaDescriptor {
  contentTypeId: string;
}

export async function resolveSchema(slug: string): Promise<ResolvedSchema | null> {
  const { db, maxPageSize } = s();
  const [ct] = await db.select().from(contentTypes).where(eq(contentTypes.collectionSlug, slug)).limit(1);
  if (!ct) return null;
  const fieldRows = await db
    .select({ name: contentFields.name, fieldType: contentFields.fieldType })
    .from(contentFields)
    .where(eq(contentFields.contentTypeId, ct.id))
    .orderBy(asc(contentFields.sortOrder));
  const localeRows = await db.select().from(locales).where(eq(locales.isActive, true));
  const fields: Record<string, string> = {};
  for (const f of fieldRows) fields[f.name] = f.fieldType;
  const def = localeRows.find((l) => l.isDefault)?.code ?? localeRows[0]?.code ?? "en";
  return {
    contentTypeId: ct.id,
    slug: ct.collectionSlug,
    kind: ct.kind === "single" ? "single" : "collection",
    isLocalized: ct.isLocalized,
    fields,
    limits: { ...DEFAULT_LIMITS, maxPageSize },
    locales: { codes: localeRows.map((l) => l.code), default: def },
  };
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export type ContentItem = Record<string, unknown>;

interface Row {
  id: string;
  documentId: string;
  data: unknown;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  locale: string;
}

const rowSelection = {
  id: documents.id,
  documentId: documents.documentId,
  data: documentVersions.data,
  createdAt: documents.createdAt,
  updatedAt: documentVersions.createdAt,
  publishedAt: documentLocales.publishedAt,
  locale: documentLocales.locale,
};

function iso(d: Date | null): string | null {
  return d ? new Date(d).toISOString() : null;
}

/**
 * Flat Strapi v5 item (FR-023). Content keys without a field row are
 * dropped; `fields` restricts to the selection plus id/documentId (FR-020).
 */
export function toItem(row: Row, schema: SchemaDescriptor, fields: string[] | null = null): ContentItem {
  const data = (row.data && typeof row.data === "object" ? row.data : {}) as Record<string, unknown>;
  const full: ContentItem = { id: row.id, documentId: row.documentId };
  // Schema field order (sortOrder), not JSONB storage order.
  for (const key of Object.keys(schema.fields)) {
    if (Object.prototype.hasOwnProperty.call(data, key)) full[key] = data[key];
  }
  full.createdAt = iso(row.createdAt);
  full.updatedAt = iso(row.updatedAt);
  full.publishedAt = iso(row.publishedAt);
  full.locale = row.locale;
  if (!fields) return full;
  const out: ContentItem = { id: full.id, documentId: full.documentId };
  for (const f of fields) if (f in full) out[f] = full[f];
  return out;
}

function baseQuery(db: Db, where: SQL) {
  return db
    .select(rowSelection)
    .from(documents)
    .innerJoin(documentLocales, eq(documentLocales.documentId, documents.id))
    .innerJoin(documentVersions, eq(documentVersions.id, documentLocales.publishedVersionId))
    .where(where);
}

function meta(q: ContentQuery): Record<string, unknown> {
  return q.populateRequested ? { notices: [POPULATE_NOTICE] } : {};
}

export interface ListResult {
  data: ContentItem[];
  meta: { pagination: Record<string, number>; notices?: string[] };
}

export async function list(schema: ResolvedSchema, q: ContentQuery): Promise<ListResult> {
  const { db } = s();
  const where = q.filter
    ? sql`${publishedWhere(schema.contentTypeId, q.locale)} AND ${filterSql(q.filter)}`
    : publishedWhere(schema.contentTypeId, q.locale);
  const { limit, offset } = pageWindow(q.pagination);
  const rows = (await baseQuery(db, where).orderBy(orderBySql(q.sort)).limit(limit).offset(offset)) as Row[];

  let total: number | undefined;
  if (q.pagination.withCount) {
    const [c] = await db
      .select({ n: sql<string>`count(*)` })
      .from(documents)
      .innerJoin(documentLocales, eq(documentLocales.documentId, documents.id))
      .innerJoin(documentVersions, eq(documentVersions.id, documentLocales.publishedVersionId))
      .where(where);
    total = Number(c?.n ?? 0);
  }

  const p = q.pagination;
  const pagination: Record<string, number> = p.mode === "page"
    ? { page: p.page, pageSize: p.pageSize }
    : { start: p.start, limit: p.limit };
  if (total !== undefined) {
    if (p.mode === "page") pagination.pageCount = total === 0 ? 0 : Math.ceil(total / p.pageSize);
    pagination.total = total;
  }
  return { data: rows.map((r) => toItem(r, schema, q.fields)), meta: { pagination, ...meta(q) } };
}

export async function findOne(schema: ResolvedSchema, documentId: string, q: ContentQuery): Promise<{ data: ContentItem; meta: Record<string, unknown> }> {
  const { db } = s();
  const where = sql`${publishedWhere(schema.contentTypeId, q.locale)} AND ${documents.documentId} = ${documentId}::uuid`;
  const [row] = (await baseQuery(db, where).limit(1)) as Row[];
  if (!row) throw notFound();
  return { data: toItem(row, schema, q.fields), meta: meta(q) };
}

/** Single type: the earliest-created published document in the locale (plan, Complexity Tracking). */
export async function findSingle(schema: ResolvedSchema, q: ContentQuery): Promise<{ data: ContentItem; meta: Record<string, unknown> }> {
  const { db } = s();
  const [row] = (await baseQuery(db, publishedWhere(schema.contentTypeId, q.locale))
    .orderBy(asc(documents.createdAt), asc(documents.id))
    .limit(1)) as Row[];
  if (!row) throw notFound();
  return { data: toItem(row, schema, q.fields), meta: meta(q) };
}
