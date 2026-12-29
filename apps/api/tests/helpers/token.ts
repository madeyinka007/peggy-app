/** Seed an API token for HTTP tests via the real createToken (T920). */
import { createToken } from "@peggy/auth";
import type pg from "pg";

export interface TestToken {
  token: string;
  id: string;
  userId: string;
}

export async function createTestToken(
  c: pg.Client,
  opts: { scopes?: string[]; prefix?: "pk_" | "sk_"; active?: boolean } = {},
): Promise<TestToken> {
  const email = `content-api-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO "user" (name, email, is_active) VALUES ('Content API Test', $1, $2) RETURNING id`,
    [email, opts.active ?? true],
  );
  const userId = rows[0]!.id;
  const row = await createToken(userId, "test", opts.scopes ?? ["content:read"], opts.prefix ?? "pk_");
  return { token: row.token, id: row.id!, userId };
}

export const bearer = (t: TestToken | string) => `Bearer ${typeof t === "string" ? t : t.token}`;
