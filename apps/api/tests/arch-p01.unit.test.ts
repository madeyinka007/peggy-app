/** T952: constitution P-01 — the content API router never touches the DB. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("../src/routes/content-api.ts", import.meta.url)), "utf8");
const imports = [...src.matchAll(/from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g)]
  .map((m) => m[1] ?? m[2] ?? m[3]);

describe("P-01: content-api router has no DB access", () => {
  it("found its imports", () => {
    expect(imports).toContain("@peggy/auth");
  });
  it.each(["@peggy/db", "drizzle-orm", "pg", "postgres"])("does not import %s", (mod) => {
    expect(imports.filter((i) => i === mod || i?.startsWith(`${mod}/`))).toEqual([]);
  });
});
