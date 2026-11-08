import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import pg from "pg";
import {
  createContentType, getContentType, deleteContentType,
  createField, getField, updateField, deleteField,
  createComponent, getComponent,
  createDocument,
  isUuidLike,
} from "./index.js";

let raw: pg.Client;

beforeAll(async () => {
  raw = new pg.Client({ connectionString: process.env.DATABASE_URL! });
  await raw.connect();
  // Ensure default locale exists (documents FK document_locales.locale -> locales.code)
  await raw.query(
    `INSERT INTO locales (code, name, is_default, is_active) VALUES ('en', 'English', true, true)
     ON CONFLICT (code) DO UPDATE SET is_default = true`,
  );
});

afterAll(async () => {
  await raw.end();
});

beforeEach(async () => {
  // TRUNCATE, not DELETE: 0004_convergence makes document_versions immutable
  // via a row trigger that rejects DELETEs. TRUNCATE bypasses row triggers;
  // CASCADE resolves FK ordering in a single statement.
  await raw.query("TRUNCATE document_locales, document_versions, document_relations, documents, media_usage, content_fields, components, content_types CASCADE");
  await raw.query("DELETE FROM schema_versions WHERE owner_kind IN ('content_type','component')");
  await raw.query(
    `INSERT INTO locales (code, name, is_default, is_active) VALUES ('en', 'English', true, true)
     ON CONFLICT (code) DO UPDATE SET is_default = true`,
  );
});

describe("isUuidLike (T802/US2 route-guard predicate)", () => {
  it("accepts lowercase UUIDs", () => {
    expect(isUuidLike("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
  });

  it("accepts uppercase UUIDs", () => {
    expect(isUuidLike("123E4567-E89B-12D3-A456-426614174000")).toBe(true);
  });

  it("accepts well-formed but unknown UUIDs (route must 404, not 400)", () => {
    expect(isUuidLike("00000000-0000-0000-0000-000000000000")).toBe(true);
  });

  it("rejects T117 crash inputs and other malformed ids", () => {
    expect(isUuidLike("f-x")).toBe(false);
    expect(isUuidLike("ct-x")).toBe(false);
    expect(isUuidLike("not-a-uuid")).toBe(false);
    expect(isUuidLike("")).toBe(false);
    expect(isUuidLike("123e4567-e89b-12d3-a456-42661417400")).toBe(false); // short
    expect(isUuidLike("123e4567-e89b-12d3-a456-4266141740000")).toBe(false); // long
    expect(isUuidLike("123e4567e89b12d3a456426614174000")).toBe(false); // no dashes
    expect(isUuidLike("xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx")).toBe(false); // non-hex
  });
});

describe("Field owner scoping (T803/US3)", () => {
  it("updateField under the wrong type returns null and leaves the field unchanged", async () => {
    const a = await createContentType({ name: "typea", kind: "collection", collectionSlug: "aas" });
    const b = await createContentType({ name: "typeb", kind: "collection", collectionSlug: "bbs" });
    const fieldB = await createField({ contentTypeId: b.id, name: "subtitle", fieldType: "text" });

    await expect(
      updateField(fieldB!.id, { label: "Hacked" }, { contentTypeId: a.id }),
    ).resolves.toBeNull();
    expect((await getField(fieldB!.id))!.label).toBeNull();

    // No version bump on either owner from the rejected write.
    expect((await getContentType(a.id))!.activeSchemaVersion).toBe(1);
    expect((await getContentType(b.id))!.activeSchemaVersion).toBe(2);
  });

  it("updateField under the right type succeeds with a version bump", async () => {
    const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts" });
    const field = await createField({ contentTypeId: ct.id, name: "title", fieldType: "text" });
    const updated = await updateField(field!.id, { label: "Title" }, { contentTypeId: ct.id });
    expect(updated!.label).toBe("Title");
    expect((await getContentType(ct.id))!.activeSchemaVersion).toBe(3);
  });

  it("deleteField under the wrong type returns null and keeps the row", async () => {
    const a = await createContentType({ name: "typea", kind: "collection", collectionSlug: "aas" });
    const b = await createContentType({ name: "typeb", kind: "collection", collectionSlug: "btypes" });
    const fieldB = await createField({ contentTypeId: b.id, name: "subtitle", fieldType: "text" });

    await expect(deleteField(fieldB!.id, { contentTypeId: a.id })).resolves.toBeNull();
    expect(await getField(fieldB!.id)).not.toBeNull();
    expect((await getContentType(b.id))!.activeSchemaVersion).toBe(2);
  });

  it("deleteField under the right type deprecates with a version bump", async () => {
    const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts" });
    const field = await createField({ contentTypeId: ct.id, name: "title", fieldType: "text" });
    const deleted = await deleteField(field!.id, { contentTypeId: ct.id });
    expect(deleted).not.toBeNull();
    expect(await getField(field!.id)).not.toBeNull(); // deprecated, not dropped
    expect((await getContentType(ct.id))!.activeSchemaVersion).toBe(3);
  });

  it("component-owned field rejects a contentTypeId owner and accepts its componentId", async () => {
    const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts" });
    const comp = await createComponent({ name: "seo" });
    const field = await createField({ componentId: comp.id, name: "meta", fieldType: "text" });

    await expect(
      updateField(field!.id, { label: "Hacked" }, { contentTypeId: ct.id }),
    ).resolves.toBeNull();
    expect((await getField(field!.id))!.label).toBeNull();

    const updated = await updateField(field!.id, { label: "Meta" }, { componentId: comp.id });
    expect(updated!.label).toBe("Meta");
    expect((await getComponent(comp.id))!.activeSchemaVersion).toBe(3);
  });

  it("omitted owner preserves legacy behavior (existing callers unaffected)", async () => {
    const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts" });
    const field = await createField({ contentTypeId: ct.id, name: "title", fieldType: "text" });
    const updated = await updateField(field!.id, { label: "Title" });
    expect(updated!.label).toBe("Title");
  });
});

describe("Force removal (T804/US4)", () => {
  it("deletes a document-free type and returns true", async () => {
    const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts" });
    await expect(deleteContentType(ct.id)).resolves.toBe(true);
    expect(await getContentType(ct.id)).toBeNull();
  });

  it("refuses delete when documents exist (FK restrict — route maps to 409)", async () => {
    const ct = await createContentType({ name: "post", kind: "collection", collectionSlug: "posts" });
    await createField({ contentTypeId: ct.id, name: "title", fieldType: "text", required: true });
    await createDocument({ contentTypeId: ct.id, locale: "en", data: { title: "Hello" } });
    await expect(deleteContentType(ct.id)).rejects.toThrow();
    expect(await getContentType(ct.id)).not.toBeNull();
  });
});
