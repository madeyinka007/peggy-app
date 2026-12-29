/**
 * Content API benchmark (SC-908: p95 < 300 ms).
 *
 *   pnpm --filter @peggy/auth bench:content-api
 *
 * Seeds `qa-bench` with 1,000 published documents (once), then times 50
 * list queries through the same path the router uses (schema → parse →
 * SQL), excluding HTTP overhead. Prints p50/p95/max.
 */
import pg from "pg";
import { performance } from "node:perf_hooks";
import { createDbClient } from "@peggy/db";
import { parseContentQuery } from "@peggy/domain";
import { createContentType, createField, initContentApi, list, resolveSchema } from "../src/index.js";

const N_DOCS = 1000;
const N_RUNS = 50;

const QUERIES: Record<string, unknown>[] = [
  { pagination: { page: "1", pageSize: "25" } },
  { filters: { views: { $gte: "500" } }, sort: "views:desc", pagination: { pageSize: "25" } },
  { filters: { $or: [{ title: { $containsi: "doc 9" } }, { featured: "true" }] }, sort: ["title:asc"], pagination: { page: "3", pageSize: "50" } },
  { filters: { releasedOn: { $between: ["2026-01-01", "2026-06-30"] } }, sort: "releasedOn:desc,title", pagination: { start: "100", limit: "25" } },
  { filters: { title: { $startsWith: "Doc 1" } }, fields: "title,views", pagination: { pageSize: "100", withCount: "false" } },
];

/**
 * Seeds with set-based SQL on one connection. The per-document service
 * calls open a pool each (pre-existing; see research.md follow-ups) and
 * exhaust max_connections at this volume. Rows mirror what
 * createDocument + publishDocument write.
 */
async function seed(raw: pg.Client): Promise<void> {
  const { rows } = await raw.query<{ n: string }>(
    `SELECT count(*) AS n FROM documents d JOIN content_types ct ON ct.id = d.content_type_id WHERE ct.collection_slug = 'qa-bench'`,
  );
  if (Number(rows[0]?.n ?? 0) >= N_DOCS) return;
  console.log(`Seeding ${N_DOCS} published documents into qa-bench…`);
  let ctId = (await raw.query<{ id: string }>("SELECT id FROM content_types WHERE collection_slug = 'qa-bench'")).rows[0]?.id;
  if (!ctId) {
    const ct = await createContentType({ name: "qa-bench", kind: "collection", collectionSlug: "qa-bench", displayName: "QA Bench" });
    const fields: [string, string][] = [["title", "text"], ["views", "number"], ["featured", "boolean"], ["releasedOn", "date"]];
    for (const [i, [name, fieldType]] of fields.entries()) await createField({ contentTypeId: ct.id, name, fieldType, required: false, sortOrder: i + 1 });
    ctId = ct.id;
  }
  await raw.query("BEGIN");
  try {
    await raw.query(
      `WITH sv AS (
         SELECT coalesce(max(version), 1) AS v FROM schema_versions WHERE owner_kind = 'content_type' AND owner_id = $1
       ), d AS (
         INSERT INTO documents (document_id, content_type_id, created_at)
         SELECT gen_random_uuid(), $1, now() - make_interval(secs => g) FROM generate_series(1, $2) g
         RETURNING id
       ), n AS (
         SELECT id, row_number() OVER () - 1 AS i FROM d
       ), v AS (
         INSERT INTO document_versions (document_id, locale, version, data, schema_version)
         SELECT n.id, 'en', 1,
           jsonb_build_object(
             'title', 'Doc ' || n.i,
             'views', (n.i * 37) % 1000,
             'featured', n.i % 7 = 0,
             'releasedOn', '2026-' || lpad(((n.i % 12) + 1)::text, 2, '0') || '-01'),
           sv.v
         FROM n, sv
         RETURNING id, document_id
       )
       INSERT INTO document_locales (document_id, locale, draft_version_id, published_version_id, published_at, first_published_at)
       SELECT document_id, 'en', id, id, now(), now() FROM v`,
      [ctId, N_DOCS - Number(rows[0]?.n ?? 0)],
    );
    await raw.query("COMMIT");
  } catch (err) {
    await raw.query("ROLLBACK");
    throw err;
  }
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const raw = new pg.Client({ connectionString: url });
  await raw.connect();
  try {
    await raw.query(`INSERT INTO locales (code, name, is_default, is_active) VALUES ('en','English',true,true) ON CONFLICT (code) DO NOTHING`);
    await seed(raw);
  } finally {
    await raw.end();
  }
  initContentApi(createDbClient(url).db, { maxPageSize: 100 });

  const times: number[] = [];
  for (let i = 0; i < N_RUNS + 5; i++) {
    const t0 = performance.now();
    const schema = await resolveSchema("qa-bench");
    if (!schema) throw new Error("qa-bench missing");
    await list(schema, parseContentQuery(QUERIES[i % QUERIES.length], schema, { route: "list" }));
    const ms = performance.now() - t0;
    if (i >= 5) times.push(ms); // first 5 are warm-up
  }
  times.sort((a, b) => a - b);
  const f = (n: number) => `${n.toFixed(1)} ms`;
  console.log(`\n${N_RUNS} list queries over ${N_DOCS} published docs (${QUERIES.length} shapes, in-process, no HTTP):`);
  console.log(`  p50 ${f(pct(times, 50))}   p95 ${f(pct(times, 95))}   max ${f(times[times.length - 1]!)}`);
  console.log(`  SC-908 target p95 < 300 ms: ${pct(times, 95) < 300 ? "PASS" : "MISS"}`);
}

main().then(() => process.exit(0), (err: unknown) => {
  console.error(err);
  process.exit(1);
});
