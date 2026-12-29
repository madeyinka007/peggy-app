/**
 * Strapi v5–compatible content API (Slice 9), mounted at /api/v1/public.
 *
 * - Every route requires a Bearer API token with `content:read` (FR-030/031).
 *   The per-IP rate limit runs before this router, in @peggy/http (FR-032).
 * - The raw query string is parsed here with qs (depth 10, arrayLimit 100);
 *   Express's default qs settings corrupt deep Strapi filters (research R-01).
 * - This module never touches the database (constitution P-01): it calls the
 *   injected content-API service in @peggy/auth.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import qs from "qs";
import {
  ContentApiError, internalError, isUuid, notFound, parseContentQuery, validationError,
} from "@peggy/domain";
import { authenticateContentRequest, findOne, findSingle, list, resolveSchema } from "@peggy/auth";
import { createLogger } from "@peggy/shared";

const log = createLogger();

export const QS_OPTIONS = { depth: 10, arrayLimit: 100, parameterLimit: 1000, allowPrototypes: false } as const;

export function rawQueryOf(req: Request): string {
  const url = req.originalUrl ?? req.url ?? "";
  const i = url.indexOf("?");
  return i === -1 ? "" : url.slice(i + 1);
}

function param(req: Request, name: string): string {
  const v = (req.params as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

export const contentApiRouter: Router = Router();

// Access gate: token first, before any parsing or schema lookups.
contentApiRouter.use((req: Request, res: Response, next: NextFunction) => {
  authenticateContentRequest(req.headers.authorization).then(
    (principal) => {
      res.locals.principal = principal;
      next();
    },
    next,
  );
});

function parse(req: Request, schema: Parameters<typeof parseContentQuery>[1], route: "list" | "detail") {
  const rawQuery = rawQueryOf(req);
  let raw: unknown;
  try {
    raw = qs.parse(rawQuery, QS_OPTIONS);
  } catch {
    throw validationError([{ path: [], message: "Malformed query string" }]);
  }
  return parseContentQuery(raw, schema, { route, rawQuery });
}

contentApiRouter.get("/:slug", wrap(async (req, res) => {
  const schema = await resolveSchema(param(req, "slug"));
  if (!schema) throw notFound(`Content type "${param(req, "slug")}" not found`);
  if (schema.kind === "single") {
    res.json(await findSingle(schema, parse(req, schema, "detail")));
    return;
  }
  res.json(await list(schema, parse(req, schema, "list")));
}));

contentApiRouter.get("/:slug/:documentId", wrap(async (req, res) => {
  const schema = await resolveSchema(param(req, "slug"));
  if (!schema) throw notFound(`Content type "${param(req, "slug")}" not found`);
  const documentId = param(req, "documentId");
  if (!isUuid(documentId)) {
    throw validationError([{ path: ["documentId"], message: `Invalid documentId "${documentId.slice(0, 60)}": expected a UUID` }]);
  }
  if (schema.kind === "single") throw notFound();
  res.json(await findOne(schema, documentId.toLowerCase(), parse(req, schema, "detail")));
}));

// Anything else under /api/v1/public (other methods, deeper paths).
contentApiRouter.all("*", (_req: Request, _res: Response, next: NextFunction) => next(notFound()));

// Strapi-shaped errors; never leak SQL, parameters or stacks (FR-026/027).
contentApiRouter.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ContentApiError) {
    res.status(err.status).json(err.toBody());
    return;
  }
  log.error("content-api: unhandled error", {
    method: req.method,
    path: req.path,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  res.status(500).json(internalError().toBody());
});
