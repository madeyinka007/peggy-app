/**
 * Content API query model (Slice 9, data-model.md). Pure types — no
 * framework or DB imports (constitution P-02).
 */

/** Registry field types (mirrors VALID_FIELD_TYPES in @peggy/auth fields). */
export type RegistryFieldType =
  | "text" | "richtext" | "markdown" | "number" | "boolean" | "date" | "datetime"
  | "time" | "json" | "email" | "uid" | "enumeration" | "media" | "relation"
  | "component" | "dynamiczone" | "url" | "integer" | "decimal";

export interface QueryLimits {
  maxPageSize: number;
  maxDepth: number;
  maxConditions: number;
  maxSortKeys: number;
  maxInValues: number;
}

export const DEFAULT_LIMITS: Omit<QueryLimits, "maxPageSize"> = {
  maxDepth: 5,
  maxConditions: 50,
  maxSortKeys: 5,
  maxInValues: 100,
};

export interface SchemaDescriptor {
  slug: string;
  kind: "collection" | "single";
  isLocalized: boolean;
  /** Every content_fields row of the type ("active schema"). */
  fields: Record<string, RegistryFieldType | string>;
  limits: QueryLimits;
  locales: { codes: string[]; default: string };
}

export type SystemFieldName = "id" | "documentId" | "createdAt" | "updatedAt" | "publishedAt" | "locale";

export type FieldRef =
  | { source: "content"; name: string; type: string }
  | { source: "system"; name: SystemFieldName; type: string };

export const OPERATORS = [
  "$eq", "$eqi", "$ne", "$nei", "$lt", "$lte", "$gt", "$gte", "$in", "$notIn",
  "$contains", "$notContains", "$containsi", "$notContainsi",
  "$startsWith", "$startsWithi", "$endsWith", "$endsWithi",
  "$null", "$notNull", "$between",
] as const;
export type Operator = (typeof OPERATORS)[number];

export type TypedScalar = number | boolean | string | Date | null;
export type TypedValue = TypedScalar | TypedScalar[];

/** Comparison family a value is coerced to; drives SQL extraction. */
export type ValueKind = "number" | "boolean" | "datetime" | "time" | "text" | "uuid";

export type FilterNode =
  | { kind: "and" | "or"; children: FilterNode[] }
  | { kind: "not"; child: FilterNode }
  | { kind: "leaf"; field: FieldRef; valueKind: ValueKind; op: Operator; value: TypedValue };

export interface SortKey {
  field: FieldRef;
  valueKind: ValueKind;
  direction: "asc" | "desc";
}

export type Pagination =
  | { mode: "page"; page: number; pageSize: number; withCount: boolean }
  | { mode: "offset"; start: number; limit: number; withCount: boolean };

export interface ContentQuery {
  filter: FilterNode | null;
  sort: SortKey[];
  pagination: Pagination;
  /** null = all fields. */
  fields: string[] | null;
  locale: string;
  populateRequested: boolean;
}

export interface ValidationIssue {
  path: string[];
  message: string;
}

export type ContentApiErrorName =
  | "ValidationError" | "UnauthorizedError" | "ForbiddenError"
  | "NotFoundError" | "RateLimitError" | "InternalServerError";

export type ContentApiStatus = 400 | 401 | 403 | 404 | 429 | 500;

export class ContentApiError extends Error {
  readonly status: ContentApiStatus;
  override readonly name: ContentApiErrorName;
  readonly details: { errors?: ValidationIssue[] };

  constructor(status: ContentApiStatus, name: ContentApiErrorName, message: string, details: { errors?: ValidationIssue[] } = {}) {
    super(message);
    this.status = status;
    this.name = name;
    this.details = details;
  }

  /** Strapi-shaped body (contracts/content-api.md). */
  toBody(): { data: null; error: { status: number; name: string; message: string; details: { errors?: ValidationIssue[] } } } {
    return { data: null, error: { status: this.status, name: this.name, message: this.message, details: this.details } };
  }
}

export const UNAUTHORIZED_MESSAGE = "Missing or invalid API token";

export function validationError(issues: ValidationIssue[]): ContentApiError {
  const first = issues[0];
  const message = issues.length === 1 && first ? first.message : `${issues.length} validation errors`;
  return new ContentApiError(400, "ValidationError", message, { errors: issues });
}

export function unauthorized(): ContentApiError {
  return new ContentApiError(401, "UnauthorizedError", UNAUTHORIZED_MESSAGE);
}

export function forbidden(message: string): ContentApiError {
  return new ContentApiError(403, "ForbiddenError", message);
}

export function notFound(message = "Not Found"): ContentApiError {
  return new ContentApiError(404, "NotFoundError", message);
}

export function rateLimited(): ContentApiError {
  return new ContentApiError(429, "RateLimitError", "Too many requests");
}

export function internalError(): ContentApiError {
  return new ContentApiError(500, "InternalServerError", "Internal Server Error");
}
