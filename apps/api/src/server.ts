import { createApp } from "@peggy/http";
import type { AuthInstance } from "@peggy/http";
import { createDbClient } from "@peggy/db";
import { createAuth, initContentApi } from "@peggy/auth";
import { createLogger } from "@peggy/shared";
import { CloudinaryProvider } from "@peggy/storage";
import { initMediaService } from "./routes/media.js";
import { parseConfig } from "@peggy/config";
import { rbacRouter } from "./routes/rbac.js";
import { tokensRouter } from "./routes/tokens.js";
import { contentTypesRouter } from "./routes/content-types.js";
import { componentsRouter } from "./routes/components.js";
import { documentsRouter } from "./routes/documents.js";
import { contentApiRouter } from "./routes/content-api.js";
import { mediaRouter } from "./routes/media.js";
import { openapiRouter } from "./openapi.js";

const config = parseConfig();
const db = createDbClient(config.DATABASE_URL);
const auth = createAuth();

// Share one db client + provider across all media requests (avoids a new
// pool/client per call). Must run before routes handle requests.
initMediaService(db.db as never, new CloudinaryProvider());
// Content API (Slice 9): one injected db client, no per-request pools.
const contentApiLog = createLogger();
initContentApi(db.db, {
  maxPageSize: config.CONTENT_API_MAX_PAGE_SIZE,
  onError: (message, err) => contentApiLog.warn(message, { error: err instanceof Error ? err.message : String(err) }),
});

const app = createApp({
  auth: auth as AuthInstance,
  readyCheck: async () => {
    const h = await db.healthCheck();
    return h.ok;
  },
  rateLimitStore: db,
  routes: (app) => {
    app.use("/api/v1/public", contentApiRouter);
    app.use("/api/v1", rbacRouter);
    app.use("/api/v1", tokensRouter);
    app.use("/api/v1", contentTypesRouter);
    app.use("/api/v1", componentsRouter);
    app.use("/api/v1", documentsRouter);
    app.use("/api/v1", mediaRouter);
    app.use("/api/v1", openapiRouter);
  },
});

const port = config.PORT;
app.listen(port, () => {
  console.log(`peggy api listening on ${port}`);
});
