"use client";

/**
 * Content-type create/edit form (T104/US1).
 * Create mode: name + kind (collection/single, FR-108 creation-only) + slug +
 * displayName/description + toggles. Edit mode: same minus kind. Errors from
 * the server (400 duplicate/slug-check) render inline where matchable,
 * otherwise as a banner; the draft payload is always preserved on failure.
 */
import { useState } from "react";
import { ApiRequestError, createContentType, updateContentType } from "@/lib/api-client";
import { ErrorState } from "./ErrorState";
import { isUnauthorized, type RegistryView, type TypeDraft } from "@/lib/types";

export interface TypeFormProps {
  mode: "create" | "edit";
  /** Required in edit mode — seeds the draft and supplies the id. */
  initial?: RegistryView | undefined;
  /** Restored stash after a 401 redirect (R-07) — takes precedence over `initial`. */
  initialDraft?: TypeDraft | undefined;
  busy?: boolean;
  onSuccess: (saved: RegistryView) => void;
  onCancel: () => void;
  /** Called with the in-memory draft on 401 instead of showing an error (R-07). */
  onUnauthorized?: ((draft: TypeDraft) => void) | undefined;
  /** Permission string named in the 403 notice (e.g. "content-type.create"). */
  requiredPermission?: string | undefined;
}

function blankDraft(): TypeDraft {
  return {
    name: "",
    kind: "collection",
    collectionSlug: "",
    displayName: "",
    description: "",
    isLocalized: false,
    hasDraftPublish: true,
  };
}

function fromRegistry(t: RegistryView): TypeDraft {
  return {
    name: t.name,
    kind: t.kind,
    collectionSlug: t.collectionSlug,
    displayName: t.displayName ?? "",
    description: t.description ?? "",
    isLocalized: t.isLocalized,
    hasDraftPublish: t.hasDraftPublish,
  };
}

/** Map a server error onto the field it names, else null (banner). */
function fieldForError(message: string): "name" | "collectionSlug" | null {
  const m = message.toLowerCase();
  if (m.includes("collection_slug") || (m.includes("slug") && !m.includes("name"))) {
    return "collectionSlug";
  }
  if (m.includes("duplicate") || m.includes("unique") || m.includes("name")) return "name";
  return null;
}

export function TypeForm({ mode, initial, initialDraft, busy, onSuccess, onCancel, onUnauthorized, requiredPermission }: TypeFormProps) {
  const [draft, setDraft] = useState<TypeDraft>(() =>
    initialDraft ?? (mode === "edit" && initial ? fromRegistry(initial) : blankDraft()),
  );
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: "name" | "collectionSlug"; message: string } | null>(null);

  function set<K extends keyof TypeDraft>(key: K, value: TypeDraft[K]): void {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    setFieldError(null);
    try {
      const saved =
        mode === "create"
          ? await createContentType({
              name: draft.name.trim(),
              kind: draft.kind,
              collectionSlug: draft.collectionSlug.trim(),
              displayName: draft.displayName.trim() || undefined,
              description: draft.description.trim() || undefined,
              isLocalized: draft.isLocalized,
              hasDraftPublish: draft.hasDraftPublish,
            })
          : await updateContentType(initial!.id, {
              name: draft.name.trim(),
              collectionSlug: draft.collectionSlug.trim(),
              displayName: draft.displayName.trim() || undefined,
              description: draft.description.trim() || undefined,
              isLocalized: draft.isLocalized,
              hasDraftPublish: draft.hasDraftPublish,
            });
      onSuccess(saved);
    } catch (err) {
      if (isUnauthorized(err) && onUnauthorized) {
        onUnauthorized(draft);
        return;
      }
      if (err instanceof ApiRequestError && err.status === 403) {
        setBanner(
          requiredPermission
            ? `Not permitted: ${requiredPermission} is required. The server enforces permissions.`
            : "Not permitted. The server enforces permissions.",
        );
        return;
      }
      const message = err instanceof ApiRequestError ? err.message : String(err);
      const field = fieldForError(message);
      if (field) setFieldError({ field, message });
      else setBanner(message);
    } finally {
      setSaving(false);
    }
  }

  const disabled = saving || busy;
  const inputStyle = { display: "block", marginBottom: "0.75rem", width: "100%", maxWidth: 480 } as const;

  return (
    <form
      aria-label={mode === "create" ? "New content type" : "Edit content type"}
      onSubmit={(e) => void handleSubmit(e)}
    >
      <h2 style={{ marginTop: 0 }}>{mode === "create" ? "New content type" : "Edit content type"}</h2>
      {banner ? <ErrorState error={new Error(banner)} /> : null}
      <label style={inputStyle}>
        Name
        <input
          aria-label="Name"
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          required
          disabled={disabled}
          style={{ width: "100%" }}
        />
      </label>
      {fieldError?.field === "name" ? (
        <p role="alert" style={{ color: "#a00" }}>
          {fieldError.message}
        </p>
      ) : null}
      {mode === "create" ? (
        <label style={inputStyle}>
          Kind
          <select
            aria-label="Kind"
            value={draft.kind}
            onChange={(e) => set("kind", e.target.value as TypeDraft["kind"])}
            disabled={disabled}
            style={{ width: "100%" }}
          >
            <option value="collection">Collection</option>
            <option value="single">Single</option>
          </select>
        </label>
      ) : (
        <p style={{ color: "#555" }}>
          Kind: <code>{initial?.kind}</code> (immutable after creation)
        </p>
      )}
      <label style={inputStyle}>
        Collection slug
        <input
          aria-label="Collection slug"
          value={draft.collectionSlug}
          onChange={(e) => set("collectionSlug", e.target.value)}
          required
          disabled={disabled}
          pattern="[a-z0-9-]+"
          title="Lowercase letters, digits, and hyphens only"
          style={{ width: "100%" }}
        />
      </label>
      {fieldError?.field === "collectionSlug" ? (
        <p role="alert" style={{ color: "#a00" }}>
          {fieldError.message}
        </p>
      ) : null}
      <label style={inputStyle}>
        Display name
        <input
          aria-label="Display name"
          value={draft.displayName}
          onChange={(e) => set("displayName", e.target.value)}
          disabled={disabled}
          style={{ width: "100%" }}
        />
      </label>
      <label style={inputStyle}>
        Description
        <textarea
          aria-label="Description"
          value={draft.description}
          onChange={(e) => set("description", e.target.value)}
          disabled={disabled}
          style={{ width: "100%" }}
        />
      </label>
      <label style={{ display: "block", marginBottom: "0.5rem" }}>
        <input
          type="checkbox"
          checked={draft.isLocalized}
          onChange={(e) => set("isLocalized", e.target.checked)}
          disabled={disabled}
        />{" "}
        Localized (i18n)
      </label>
      <label style={{ display: "block", marginBottom: "0.75rem" }}>
        <input
          type="checkbox"
          checked={draft.hasDraftPublish}
          onChange={(e) => set("hasDraftPublish", e.target.checked)}
          disabled={disabled}
        />{" "}
        Draft &amp; publish
      </label>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" disabled={disabled} style={{ cursor: "pointer" }}>
          {saving ? "Saving…" : mode === "create" ? "Create type" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} disabled={disabled} style={{ cursor: "pointer" }}>
          Cancel
        </button>
      </div>
    </form>
  );
}
