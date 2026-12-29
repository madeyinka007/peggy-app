/**
 * T919 (US7): HTTP access gate — 401/403/200 and the 100/min/IP limit
 * (FR-030..FR-032, SC-909).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import type pg from "pg";
import { createContentType, createField, createDocument, publishDocument, revokeToken } from "@peggy/auth";
import { buildTestApp, rawClient, resetContent } from "./helpers/app.js";
import { bearer, createTestToken } from "./helpers/token.js";

let c: pg.Client;
const app = buildTestApp();

beforeAll(async () => { c = await rawClient(); });
afterAll(async () => { await c.end(); });
beforeEach(async () => {
  await resetContent(c);
  const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts", displayName: "Post" });
  await createField({ contentTypeId: ct.id, name: "title", fieldType: "text", required: true, sortOrder: 1 });
  const doc = (await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "Live" } })) as { id: string };
  await publishDocument(doc.id, "en");
});

describe("content API access (US7)", () => {
  it("returns one identical 401 body for every unauthenticated case", async () => {
    const revoked = await createTestToken(c);
    await revokeToken(revoked.id, revoked.userId);
    const inactive = await createTestToken(c, { active: false });
    const headers: (string | undefined)[] = [undefined, "Token x", "Bearer nope", bearer(revoked), bearer(inactive)];
    const bodies = new Set<string>();
    for (const h of headers) {
      const r = request(app).get("/api/v1/public/posts");
      const res = h ? await r.set("Authorization", h) : await r;
      expect(res.status).toBe(401);
      expect(res.body.error.name).toBe("UnauthorizedError");
      expect(res.body.data).toBeNull();
      bodies.add(JSON.stringify(res.body));
    }
    expect(bodies.size).toBe(1);
  });

  it("does not accept a session cookie in place of a token", async () => {
    const res = await request(app).get("/api/v1/public/posts").set("Cookie", "better-auth.session_token=anything");
    expect(res.status).toBe(401);
  });

  it("returns 403 for a token without content:read", async () => {
    const t = await createTestToken(c, { scopes: [] });
    const res = await request(app).get("/api/v1/public/posts").set("Authorization", bearer(t));
    expect(res.status).toBe(403);
    expect(res.body.error.name).toBe("ForbiddenError");
  });

  it("serves published content to pk_ and sk_ tokens with content:read", async () => {
    for (const prefix of ["pk_", "sk_"] as const) {
      const t = await createTestToken(c, { prefix });
      const res = await request(app).get("/api/v1/public/posts").set("Authorization", bearer(t));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].title).toBe("Live");
    }
  });

  it("rate limits per IP before checking the token (429 + Retry-After)", async () => {
    const limited = buildTestApp({ publicRateLimit: { limit: 3, windowMs: 60_000 } });
    const t = await createTestToken(c);
    for (let i = 0; i < 3; i++) {
      const ok = await request(limited).get("/api/v1/public/posts").set("Authorization", bearer(t));
      expect(ok.status).toBe(200);
    }
    const blocked = await request(limited).get("/api/v1/public/posts").set("Authorization", bearer(t));
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.name).toBe("RateLimitError");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    const anon = await request(limited).get("/api/v1/public/posts");
    expect(anon.status).toBe(429);
  });
});

describe("rate limit behind a proxy (code review)", () => {
  it("gives each forwarded client its own bucket when trustProxy is set", async () => {
    const t = await createTestToken(c);
    const behindProxy = buildTestApp({ publicRateLimit: { limit: 2, windowMs: 60_000 }, trustProxy: "1" });
    const hit = (ip: string) => request(behindProxy).get("/api/v1/public/posts").set("Authorization", bearer(t)).set("X-Forwarded-For", ip);
    expect((await hit("203.0.113.1")).status).toBe(200);
    expect((await hit("203.0.113.1")).status).toBe(200);
    expect((await hit("203.0.113.1")).status).toBe(429);
    // A different client behind the same proxy is unaffected.
    expect((await hit("203.0.113.2")).status).toBe(200);
  });

  it("without trustProxy, a spoofed X-Forwarded-For does not escape the limit", async () => {
    const t = await createTestToken(c);
    const direct = buildTestApp({ publicRateLimit: { limit: 2, windowMs: 60_000 } });
    const hit = (ip: string) => request(direct).get("/api/v1/public/posts").set("Authorization", bearer(t)).set("X-Forwarded-For", ip);
    expect((await hit("203.0.113.3")).status).toBe(200);
    expect((await hit("203.0.113.4")).status).toBe(200);
    expect((await hit("203.0.113.5")).status).toBe(429);
  });
});
