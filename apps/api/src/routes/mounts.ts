/**
 * Single source of truth for API route mounts, shared by server.ts,
 * lambda.ts and the OpenAPI coverage test (constitution VII, FR-029).
 */
import type { Express, Router } from "express";
import { rbacRouter } from "./rbac.js";
import { tokensRouter } from "./tokens.js";
import { contentTypesRouter } from "./content-types.js";
import { componentsRouter } from "./components.js";
import { documentsRouter } from "./documents.js";
import { contentApiRouter } from "./content-api.js";
import { mediaRouter } from "./media.js";
import { openapiRouter } from "../openapi.js";

export const API_MOUNTS: ReadonlyArray<readonly [prefix: string, router: Router]> = [
  ["/api/v1/public", contentApiRouter],
  ["/api/v1", rbacRouter],
  ["/api/v1", tokensRouter],
  ["/api/v1", contentTypesRouter],
  ["/api/v1", componentsRouter],
  ["/api/v1", documentsRouter],
  ["/api/v1", mediaRouter],
  ["/api/v1", openapiRouter],
];

export function mountApiRoutes(app: Express): void {
  for (const [prefix, router] of API_MOUNTS) app.use(prefix, router);
}
