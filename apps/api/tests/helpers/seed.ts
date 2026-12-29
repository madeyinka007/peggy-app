/** Shared seeding for content-API HTTP suites. */
import type pg from "pg";
import { createContentType, createField, createDocument, publishDocument } from "@peggy/auth";

export interface Seeded {
  publishedId: string;
  draftId: string;
  singlePublishedId: string;
}

async function publicId(c: pg.Client, id: string): Promise<string> {
  const { rows } = await c.query<{ document_id: string }>("SELECT document_id FROM documents WHERE id = $1", [id]);
  return rows[0]!.document_id;
}

/** Collection `articles` (one published, one draft) + single type `homepage`. */
export async function seedArticlesAndHomepage(c: pg.Client): Promise<Seeded> {
  const ct = await createContentType({ name: "article", kind: "collection", collectionSlug: "articles", displayName: "Article" });
  const fields: [string, string][] = [["title", "text"], ["body", "richtext"], ["views", "number"], ["meta", "json"], ["author", "relation"]];
  for (const [i, [name, fieldType]] of fields.entries()) {
    await createField({ contentTypeId: ct.id, name, fieldType, required: false, sortOrder: i + 1 });
  }
  const pub = (await createDocument({
    contentTypeId: ct.id, locale: "en",
    data: { title: "Published", body: "<p>hi</p>", views: 3, meta: { a: 1 } },
  })) as { id: string };
  await publishDocument(pub.id, "en");
  const draft = (await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "Secret draft", views: 99 } })) as { id: string };

  const home = await createContentType({ name: "homepage", kind: "single", collectionSlug: "homepage", displayName: "Homepage" });
  await createField({ contentTypeId: home.id, name: "headline", fieldType: "text", required: false, sortOrder: 1 });
  const h1 = (await createDocument({ contentTypeId: home.id, locale: "en", data: { headline: "Welcome" } })) as { id: string };
  await publishDocument(h1.id, "en");

  return { publishedId: await publicId(c, pub.id), draftId: await publicId(c, draft.id), singlePublishedId: await publicId(c, h1.id) };
}
