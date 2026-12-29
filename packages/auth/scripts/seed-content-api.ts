/**
 * Seed the quickstart §2 dataset and print a fresh content:read token.
 *
 *   pnpm --filter @peggy/auth seed:content-api
 *
 * Idempotent: if `qa-articles` already exists the content is left alone and
 * only a new token is minted. Uses DATABASE_URL from .env.development.
 */
import pg from "pg";
import { createContentType, createField, createDocument, publishDocument, createToken } from "../src/index.js";

const TITLES = ["Launch day", "launch recap", "100% growth", "100 ways", "under_score"];

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const raw = new pg.Client({ connectionString: url });
  await raw.connect();
  try {
    await raw.query(`INSERT INTO locales (code, name, is_default, is_active) VALUES ('en','English',true,true) ON CONFLICT (code) DO NOTHING`);
    const existing = await raw.query("SELECT 1 FROM content_types WHERE collection_slug = 'qa-articles'");
    if (existing.rowCount) {
      console.log("qa-articles already seeded; minting a token only.");
    } else {
      const ct = await createContentType({ name: "qa-article", kind: "collection", collectionSlug: "qa-articles", displayName: "QA Article" });
      const fields: [string, string][] = [["title", "text"], ["views", "number"], ["featured", "boolean"], ["releasedOn", "date"], ["slug", "uid"]];
      for (const [i, [name, fieldType]] of fields.entries()) {
        await createField({ contentTypeId: ct.id, name, fieldType, required: false, sortOrder: i + 1 });
      }
      for (let i = 0; i < 25; i++) {
        const month = String((i % 12) + 1).padStart(2, "0");
        const data = {
          title: `${TITLES[i % TITLES.length]} ${i}`,
          views: [9, 10, 2, 10, 50][i % 5],
          featured: i % 3 === 0,
          releasedOn: `2026-${month}-15`,
          slug: `qa-${i}`,
        };
        const d = (await createDocument({ contentTypeId: ct.id, locale: "en", data })) as { id: string };
        await publishDocument(d.id, "en");
      }
      for (let i = 0; i < 2; i++) {
        await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: `Draft only ${i}`, views: 10, slug: `qa-draft-${i}` } });
      }
      const home = await createContentType({ name: "qa-home", kind: "single", collectionSlug: "qa-home", displayName: "QA Home" });
      await createField({ contentTypeId: home.id, name: "headline", fieldType: "text", required: false, sortOrder: 1 });
      const h = (await createDocument({ contentTypeId: home.id, locale: "en", data: { headline: "Welcome to Peggy" } })) as { id: string };
      await publishDocument(h.id, "en");
      console.log("Seeded qa-articles (25 published, 2 drafts) and qa-home.");
    }

    let { rows } = await raw.query<{ id: string }>(`SELECT id FROM "user" WHERE is_active ORDER BY is_super_admin DESC, created_at LIMIT 1`);
    if (!rows[0]) {
      ({ rows } = await raw.query<{ id: string }>(`INSERT INTO "user" (name, email) VALUES ('Content API seed', 'content-api-seed@localhost') RETURNING id`));
    }
    const token = await createToken(rows[0]!.id, `content-api-seed ${new Date().toISOString()}`, ["content:read"], "pk_");
    console.log("\ncontent:read token (shown once):\n");
    console.log(`  export T=${token.token}`);
    console.log(`  curl -H "Authorization: Bearer $T" http://localhost:3000/api/v1/public/qa-articles\n`);
  } finally {
    await raw.end();
  }
}

main().then(() => process.exit(0), (err: unknown) => {
  console.error(err);
  process.exit(1);
});
