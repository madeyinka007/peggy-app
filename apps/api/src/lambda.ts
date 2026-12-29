import serverless from "serverless-http";
import { createApp } from "@peggy/http";
import type { AuthInstance } from "@peggy/http";
import { createDbClient } from "@peggy/db";
import { createAuth, initContentApi } from "@peggy/auth";
import { createLogger } from "@peggy/shared";
import { CloudinaryProvider } from "@peggy/storage";
import { initMediaService } from "./routes/media.js";
import { parseConfig } from "@peggy/config";
import { mountApiRoutes } from "./routes/mounts.js";

const config = parseConfig();
const db = createDbClient(config.DATABASE_URL);
const auth = createAuth();

// Share one db client + provider across invocations in a warm container.
initMediaService(db.db as never, new CloudinaryProvider());
// Content API (Slice 9): one injected db client, no per-request pools.
const contentApiLog = createLogger();
initContentApi(db.db, {
  maxPageSize: config.CONTENT_API_MAX_PAGE_SIZE,
  onError: (message, err) => contentApiLog.warn(message, { error: err instanceof Error ? err.message : String(err) }),
});

export const handler = serverless(
  createApp({
    auth: auth as AuthInstance,
    readyCheck: async () => {
      const h = await db.healthCheck();
      return h.ok;
    },
    rateLimitStore: db,
    trustProxy: config.TRUST_PROXY,
    routes: mountApiRoutes,
  }),
  { binary: false },
);
