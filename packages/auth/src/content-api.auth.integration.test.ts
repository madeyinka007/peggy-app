/**
 * T918 (US7): content-API token authentication — FR-030, FR-031, FR-033.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import pg from "pg";
import { ContentApiError, UNAUTHORIZED_MESSAGE } from "@peggy/domain";
import { authenticateContentRequest } from "./content-api.js";
import { createToken, revokeToken } from "./tokens.js";
import { ensureContentApi } from "./test-support/content-api.js";

let raw: pg.Client;

async function makeUser(active = true): Promise<string> {
  const { rows } = await raw.query<{ id: string }>(
    `INSERT INTO "user" (name, email, is_active) VALUES ('T', $1, $2) RETURNING id`,
    [`auth-${Date.now()}-${Math.random()}@test.local`, active],
  );
  return rows[0]!.id;
}

async function expectError(header: string | undefined, status: number): Promise<ContentApiError> {
  try {
    await authenticateContentRequest(header);
  } catch (e) {
    expect(e).toBeInstanceOf(ContentApiError);
    expect((e as ContentApiError).status).toBe(status);
    return e as ContentApiError;
  }
  throw new Error("expected authenticateContentRequest to throw");
}

beforeAll(async () => {
  raw = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await raw.connect();
  ensureContentApi();
});
afterAll(async () => { await raw.end(); });
beforeEach(async () => { await raw.query("DELETE FROM api_tokens"); });

describe("authenticateContentRequest (US7)", () => {
  it("rejects missing, malformed, unknown, revoked and inactive-owner tokens with one identical 401", async () => {
    const uid = await makeUser();
    const revoked = await createToken(uid, "r", ["content:read"]);
    await revokeToken(revoked.id!, uid);
    const inactive = await createToken(await makeUser(false), "i", ["content:read"]);
    const cases = [
      undefined,
      "",
      "Token abc",
      "Bearer nope",
      `Bearer pk_${"0".repeat(64)}`,
      `Bearer ${revoked.token}`,
      `Bearer ${inactive.token}`,
    ];
    const bodies = new Set<string>();
    for (const h of cases) {
      const e = await expectError(h, 401);
      expect(e.message).toBe(UNAUTHORIZED_MESSAGE);
      bodies.add(JSON.stringify(e.toBody()));
    }
    expect(bodies.size).toBe(1);
  });

  it("rejects a valid token without content:read with 403", async () => {
    const t = await createToken(await makeUser(), "noscope", []);
    const e = await expectError(`Bearer ${t.token}`, 403);
    expect(e.name).toBe("ForbiddenError");
  });

  it("accepts pk_ and sk_ tokens with content:read and updates last_used_at", async () => {
    const uid = await makeUser();
    for (const prefix of ["pk_", "sk_"] as const) {
      const t = await createToken(uid, prefix, ["content:read"], prefix);
      const p = await authenticateContentRequest(`Bearer ${t.token}`);
      expect(p).toEqual({ tokenId: t.id, userId: uid, prefix, scopes: ["content:read"] });
      let used: Date | null = null;
      for (let i = 0; i < 20 && !used; i++) {
        const { rows } = await raw.query<{ last_used_at: Date | null }>("SELECT last_used_at FROM api_tokens WHERE id = $1", [t.id]);
        used = rows[0]?.last_used_at ?? null;
        if (!used) await new Promise((r) => setTimeout(r, 25));
      }
      expect(used).not.toBeNull();
    }
  });
});
