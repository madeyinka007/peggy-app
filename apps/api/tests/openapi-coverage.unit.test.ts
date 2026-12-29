/**
 * T951: every mounted METHOD path must appear in the OpenAPI document
 * (constitution VII, FR-029, research R-16). Walks the real Express router
 * stacks from API_MOUNTS plus the routes createApp adds itself.
 */
import { describe, it, expect } from "vitest";
import type { Router } from "express";
import { createApp } from "@peggy/http";
import { API_MOUNTS, mountApiRoutes } from "../src/routes/mounts.js";
import { openapiSpec } from "../src/openapi.js";

interface Layer {
  route?: { path: string | string[]; methods: Record<string, boolean> };
}

/** Express `/a/:id` → OpenAPI `/a/{id}`. */
const toOpenApi = (p: string) => p.replace(/:([A-Za-z0-9_]+)/g, "{$1}");

function routesOf(prefix: string, router: { stack: Layer[] }): string[] {
  const out: string[] = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
    for (const p of paths) {
      if (p === "*") continue; // catch-all 404 handlers are not endpoints
      for (const [method, on] of Object.entries(layer.route.methods)) {
        if (!on || method === "_all") continue;
        out.push(`${method.toUpperCase()} ${toOpenApi(prefix + (p === "/" ? "" : p))}`);
      }
    }
  }
  return out;
}

function documented(): Set<string> {
  const set = new Set<string>();
  for (const [path, ops] of Object.entries(openapiSpec.paths as Record<string, Record<string, unknown>>)) {
    for (const m of Object.keys(ops)) set.add(`${m.toUpperCase()} ${path}`);
  }
  return set;
}

describe("OpenAPI coverage", () => {
  it("documents every mounted route", () => {
    const app = createApp({ routes: mountApiRoutes }) as unknown as { _router: { stack: Layer[] } };
    const mounted = [
      ...routesOf("", app._router),
      ...API_MOUNTS.flatMap(([prefix, router]) => routesOf(prefix, router as unknown as Router & { stack: Layer[] })),
    ];
    expect(mounted.length).toBeGreaterThan(30);
    const docs = documented();
    const missing = [...new Set(mounted)].filter((r) => !docs.has(r)).sort();
    expect(missing).toEqual([]);
  });

  it("content API routes declare bearerAuth", () => {
    const paths = openapiSpec.paths as Record<string, { get: { security?: unknown } }>;
    for (const p of ["/api/v1/public/{slug}", "/api/v1/public/{slug}/{documentId}"]) {
      expect(paths[p]?.get.security).toEqual([{ bearerAuth: [] }]);
    }
  });
});
