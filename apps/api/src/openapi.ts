import { Router } from "express";

const contentError = { content: { "application/json": { schema: { $ref: "#/components/schemas/ContentError" } } } };
const contentErrorResponses = {
  "400": { description: "ValidationError (details.errors lists each problem with its path)", ...contentError },
  "401": { description: "UnauthorizedError: missing or invalid API token", ...contentError },
  "403": { description: "ForbiddenError: token lacks content:read", ...contentError },
  "404": { description: "NotFoundError", ...contentError },
  "429": { description: "RateLimitError (Retry-After header set)", ...contentError },
  "500": { description: "InternalServerError (generic; no internals)", ...contentError },
};

// OpenAPI 3.0 snapshot (FR-016, FR-029). tests/openapi-coverage.unit.test.ts
// fails if a mounted route is missing here.
export const openapiSpec = {
  openapi: "3.0.3",
  info: { title: "Peggy CMS API", version: "0.2.0" },
  paths: {
    "/health": { get: { summary: "Health check", responses: { "200": { description: "OK" } } } },
    "/ready": { get: { summary: "Readiness check", responses: { "200": { description: "Ready" }, "503": { description: "Not ready" } } } },
    "/api/auth/*": { post: { summary: "Better Auth endpoints (sign-up, sign-in, sign-out, get-session)", responses: { "200": { description: "OK" } } } },
    "/api/v1/roles": { get: { summary: "List roles" }, post: { summary: "Create role" } },
    "/api/v1/roles/{id}": { get: { summary: "Get role" }, put: { summary: "Update role" }, delete: { summary: "Delete role" } },
    "/api/v1/permissions": { get: { summary: "List permissions" }, post: { summary: "Create permission" } },
    "/api/v1/roles/{roleId}/permissions": { post: { summary: "Assign permission to role" } },
    "/api/v1/roles/{roleId}/permissions/{permissionId}": { delete: { summary: "Remove permission from role" } },
    "/api/v1/users/{userId}/roles": { post: { summary: "Assign role to user" } },
    "/api/v1/users/{userId}/roles/{roleId}": { delete: { summary: "Remove role from user" } },
    "/api/v1/tokens": { get: { summary: "List tokens" }, post: { summary: "Create token" } },
    "/api/v1/tokens/{id}": { delete: { summary: "Revoke token" } },
    "/api/v1/content-types": { get: { summary: "List content types" }, post: { summary: "Create content type" } },
    "/api/v1/content-types/{id}": { get: { summary: "Get content type" }, put: { summary: "Update content type" }, delete: { summary: "Delete content type" } },
    "/api/v1/content-types/{id}/fields": { get: { summary: "List fields" }, post: { summary: "Create field" } },
    "/api/v1/content-types/{id}/fields/{fieldId}": { put: { summary: "Update field" }, delete: { summary: "Delete field" } },
    "/api/v1/content-types/{id}/versions": { get: { summary: "List schema versions" } },
    "/api/v1/components": { get: { summary: "List components" }, post: { summary: "Create component" } },
    "/api/v1/components/{id}": { get: { summary: "Get component" }, put: { summary: "Update component" }, delete: { summary: "Delete component" } },
    "/api/v1/components/{id}/fields": { get: { summary: "List component fields" }, post: { summary: "Create component field" } },
    "/api/v1/components/{id}/fields/{fieldId}": { put: { summary: "Update component field" }, delete: { summary: "Delete component field" } },
    "/api/v1/openapi.json": { get: { summary: "This OpenAPI document", responses: { "200": { description: "OpenAPI 3.0 JSON" } } } },
    "/api/v1/documents": { get: { summary: "List documents" }, post: { summary: "Create document" } },
    "/api/v1/documents/{id}": { get: { summary: "Get document" }, put: { summary: "Update document" }, delete: { summary: "Delete document" } },
    "/api/v1/documents/{id}/versions": { get: { summary: "List versions" } },
    "/api/v1/documents/{id}/restore": { post: { summary: "Restore version" } },
    "/api/v1/documents/{id}/publish": { post: { summary: "Publish document" } },
    "/api/v1/documents/{id}/unpublish": { post: { summary: "Unpublish document" } },
    "/api/v1/public/{slug}": {
      get: {
        summary: "Content API: list a collection type, or get a single type (Strapi v5 compatible)",
        description: "Published content only. Collection types return { data: Item[], meta: { pagination } }; single types return { data: Item, meta }. Requires a Bearer API token with content:read; rate limited to 100 requests/min/IP.",
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: "#/components/parameters/ContentSlug" },
          { $ref: "#/components/parameters/Filters" },
          { $ref: "#/components/parameters/Sort" },
          { $ref: "#/components/parameters/Pagination" },
          { $ref: "#/components/parameters/Fields" },
          { $ref: "#/components/parameters/Locale" },
          { $ref: "#/components/parameters/Populate" },
        ],
        responses: {
          "200": {
            description: "Items (collection) or one item (single type)",
            content: { "application/json": { schema: { oneOf: [{ $ref: "#/components/schemas/ContentList" }, { $ref: "#/components/schemas/ContentSingle" }] } } },
          },
          ...contentErrorResponses,
        },
      },
    },
    "/api/v1/public/{slug}/{documentId}": {
      get: {
        summary: "Content API: get one published document of a collection type by documentId",
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: "#/components/parameters/ContentSlug" },
          { name: "documentId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          { $ref: "#/components/parameters/Fields" },
          { $ref: "#/components/parameters/Locale" },
          { $ref: "#/components/parameters/Populate" },
        ],
        responses: {
          "200": { description: "One item", content: { "application/json": { schema: { $ref: "#/components/schemas/ContentSingle" } } } },
          ...contentErrorResponses,
        },
      },
    },
    "/api/v1/locales": { get: { summary: "List locales" }, post: { summary: "Create locale" } },
    "/api/v1/media": {
      get: {
        summary: "List media (auth-only — any authenticated user; see T042)",
        parameters: [
          { name: "folderId", in: "query", required: false, schema: { type: "string" } },
          { name: "mime", in: "query", required: false, schema: { type: "string" } },
          { name: "q", in: "query", required: false, schema: { type: "string" } },
          { name: "page", in: "query", required: false, schema: { type: "integer", default: 1 } },
          { name: "pageSize", in: "query", required: false, schema: { type: "integer", default: 25 } },
        ],
        responses: { "200": { description: "Paginated asset list; soft-deleted excluded" } },
      },
      post: {
        summary: "Confirm upload (media.upload)",
        responses: {
          "201": { description: "Created media_assets row (provider HEAD-verified)" },
          "413": { description: "PAYLOAD_TOO_LARGE — use the signed flow" },
          "422": { description: "MIME_NOT_ALLOWED / FILE_TOO_LARGE / PROVIDER_KEY_NOT_FOUND" },
        },
      },
    },
    "/api/v1/media/sign": {
      post: {
        summary: "Sign upload (media.upload)",
        responses: {
          "200": { description: "Signed Cloudinary params; browser PUTs bytes direct" },
          "422": { description: "MIME_NOT_ALLOWED / FILE_TOO_LARGE { limit, received }" },
        },
      },
    },
    "/api/v1/media/{id}": {
      get: {
        summary: "Get media (auth-only — any authenticated user; see T042)",
        responses: {
          "200": { description: "Asset row + transformUrls { thumb, card, hero, original }" },
          "404": { description: "Missing or soft-deleted" },
        },
      },
      patch: {
        summary: "Update media (media.manage)",
        responses: {
          "200": { description: "Updated row" },
          "404": { description: "Not found" },
        },
      },
      delete: {
        summary: "Delete media (media.manage)",
        parameters: [{ name: "force", in: "query", required: false, schema: { type: "boolean" } }],
        responses: {
          "204": { description: "Soft-deleted; provider destroy queued" },
          "404": { description: "Not found" },
          "409": { description: "MEDIA_REFERENCED { references[] } without ?force=true" },
        },
      },
    },
    "/api/v1/media/{id}/replace": {
      post: {
        summary: "Replace media (media.manage)",
        responses: {
          "201": { description: "New asset row; update-references moves ledger rows and retires the old row" },
          "404": { description: "Old asset not found" },
          "409": { description: "Duplicate providerKey" },
          "422": { description: "UNKNOWN_POLICY / MIME_NOT_ALLOWED / FILE_TOO_LARGE / PROVIDER_KEY_NOT_FOUND" },
        },
      },
    },
    "/api/v1/media-folders": {
      get: {
        summary: "List folders (auth-only — any authenticated user; see T042)",
        parameters: [{ name: "parentId", in: "query", required: false, schema: { type: "string" } }],
        responses: { "200": { description: "Folder list" } },
      },
      post: {
        summary: "Create folder (media.manage)",
        responses: {
          "201": { description: "Folder with materialized path" },
          "422": { description: "FOLDER_CYCLE / FOLDER_DEPTH_EXCEEDED" },
        },
      },
    },
    "/api/v1/media-folders/{id}": {
      patch: {
        summary: "Update folder (media.manage)",
        responses: {
          "200": { description: "Renamed/moved folder" },
          "404": { description: "Not found" },
          "422": { description: "FOLDER_CYCLE / FOLDER_DEPTH_EXCEEDED" },
        },
      },
      delete: {
        summary: "Delete folder (media.manage)",
        parameters: [{ name: "recursive", in: "query", required: false, schema: { type: "boolean" } }],
        responses: {
          "204": { description: "Deleted" },
          "404": { description: "Not found" },
          "409": { description: "FOLDER_NOT_EMPTY without ?recursive=true" },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", description: "API token: pk_… or sk_… followed by 64 hex chars" },
    },
    parameters: {
      ContentSlug: { name: "slug", in: "path", required: true, schema: { type: "string" }, description: "Content type collection slug" },
      Filters: {
        name: "filters", in: "query", required: false, style: "deepObject", explode: true,
        schema: { type: "object", additionalProperties: true },
        description: "Strapi filters, e.g. filters[title][$containsi]=hello. Operators: $eq $eqi $ne $nei $lt $lte $gt $gte $in $notIn $contains $notContains $containsi $notContainsi $startsWith $startsWithi $endsWith $endsWithi $null $notNull $between; logical $and $or $not. Max depth 5, 50 conditions, 100 $in values.",
      },
      Sort: { name: "sort", in: "query", required: false, schema: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] }, description: "field[:asc|desc], comma list or sort[0]=…; up to 5 keys" },
      Pagination: {
        name: "pagination", in: "query", required: false, style: "deepObject", explode: true,
        schema: { type: "object", properties: { page: { type: "integer", minimum: 1 }, pageSize: { type: "integer", minimum: 1 }, start: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1 }, withCount: { type: "boolean" } } },
        description: "page/pageSize or start/limit (not both). Default pageSize 25; max CONTENT_API_MAX_PAGE_SIZE (100).",
      },
      Fields: { name: "fields", in: "query", required: false, schema: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] }, description: "Fields to return; id and documentId always included" },
      Locale: { name: "locale", in: "query", required: false, schema: { type: "string" }, description: "Active locale code; defaults to the default locale" },
      Populate: { name: "populate", in: "query", required: false, schema: {}, description: "Accepted but not expanded yet; adds meta.notices" },
    },
    schemas: {
      ContentItem: {
        type: "object",
        required: ["id", "documentId", "createdAt", "updatedAt", "publishedAt", "locale"],
        additionalProperties: true,
        properties: {
          id: { type: "string", format: "uuid" },
          documentId: { type: "string", format: "uuid" },
          createdAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          publishedAt: { type: "string", format: "date-time" },
          locale: { type: "string" },
        },
      },
      ContentList: {
        type: "object",
        properties: {
          data: { type: "array", items: { $ref: "#/components/schemas/ContentItem" } },
          meta: {
            type: "object",
            properties: {
              pagination: {
                type: "object",
                properties: { page: { type: "integer" }, pageSize: { type: "integer" }, pageCount: { type: "integer" }, start: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" } },
              },
              notices: { type: "array", items: { type: "string" } },
            },
          },
        },
      },
      ContentSingle: {
        type: "object",
        properties: {
          data: { $ref: "#/components/schemas/ContentItem" },
          meta: { type: "object", properties: { notices: { type: "array", items: { type: "string" } } } },
        },
      },
      ContentError: {
        type: "object",
        properties: {
          data: { nullable: true, enum: [null] },
          error: {
            type: "object",
            properties: {
              status: { type: "integer" },
              name: { type: "string", enum: ["ValidationError", "UnauthorizedError", "ForbiddenError", "NotFoundError", "RateLimitError", "InternalServerError"] },
              message: { type: "string" },
              details: { type: "object", properties: { errors: { type: "array", items: { type: "object", properties: { path: { type: "array", items: { type: "string" } }, message: { type: "string" } } } } } },
            },
          },
        },
      },
    },
  },
};

export const openapiRouter: Router = Router();
openapiRouter.get("/openapi.json", (_req, res) => {
  res.json(openapiSpec);
});
