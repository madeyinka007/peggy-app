"use client";

/**
 * Component create/edit form (T112/US3).
 * Create mode: name (creation-only) + displayName/category. Edit mode: same
 * minus name. Duplicate-name 400 renders inline on the name input; payload
 * preserved on failure. 403 ⇒ inline "not permitted" banner via ErrorState
 * naming the permission; 401 ⇒ draft-stash + login redirect (R-07) via
 * onUnauthorized.
 */
import { useState } from "react";
import { ApiRequestError, createComponent, updateComponent } from "@/lib/api-client";
import { ErrorState } from "./ErrorState";
import { isUnauthorized, type ComponentDraft, type RegistryComponent } from "@/lib/types";

export interface ComponentFormProps {
  mode: "create" | "edit";
  /** Required in edit mode — seeds the draft and supplies the id. */
  initial?: RegistryComponent | undefined;
  /** Restored stash after a 401 redirect (R-07) — takes precedence over `initial`. */
  initialDraft?: ComponentDraft | undefined;
  busy?: boolean;
  onSuccess: (saved: RegistryComponent) => void;
  onCancel: () => void;
  /** Called with the in-memory draft on 401 instead of showing an error (R-07). */
  onUnauthorized?: ((draft: ComponentDraft) => void) | undefined;
  /** Permission string named in the 403 notice (e.g. "component.create"). */
  requiredPermission?: string | undefined;
}

function blankDraft(): ComponentDraft {
  return { name: "", displayName: "", category: "" };
}

function fromRegistry(c: RegistryComponent): ComponentDraft {
  return {
    name: c.name,
    displayName: c.displayName ?? "",
    category: c.category ?? "",
  };
}

/** Map a server error onto the field it names, else null (banner). */
function fieldForError(message: string): "name" | null {
  const m = message.toLowerCase();
  if (m.includes("duplicate") || m.includes("unique") || m.includes("name")) return "name";
  return null;
}

export function ComponentForm({
  mode,
  initial,
  initialDraft,
  busy,
  onSuccess,
  onCancel,
  onUnauthorized,
  requiredPermission,
}: ComponentFormProps) {
  const [draft, setDraft] = useState<ComponentDraft>(
    () => initialDraft ?? (mode === "edit" && initial ? fromRegistry(initial) : blankDraft()),
  );
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  function set<K extends keyof ComponentDraft>(key: K, value: ComponentDraft[K]): void {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    setNameError(null);
    try {
      const saved =
        mode === "create"
          ? await createComponent({
              name: draft.name.trim(),
              displayName: draft.displayName.trim() || undefined,
              category: draft.category.trim() || undefined,
            })
          : await updateComponent(initial!.id, {
              displayName: draft.displayName.trim() || undefined,
              category: draft.category.trim() || undefined,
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
      if (fieldForError(message) === "name") setNameError(message);
      else setBanner(message);
    } finally {
      setSaving(false);
    }
  }

  const disabled = saving || busy;
  const inputStyle = { display: "block", marginBottom: "0.75rem", width: "100%", maxWidth: 480 } as const;

  return (
    <form
      aria-label={mode === "create" ? "New component" : "Edit component"}
      onSubmit={(e) => void handleSubmit(e)}
    >
      <h2 style={{ marginTop: 0 }}>{mode === "create" ? "New component" : "Edit component"}</h2>
      {banner ? <ErrorState error={new Error(banner)} /> : null}
      <label style={inputStyle}>
        Name
        <input
          aria-label="Name"
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          required
          disabled={disabled || mode === "edit"}
          style={{ width: "100%" }}
        />
      </label>
      {mode === "edit" ? (
        <p style={{ color: "#555" }}>
          Name is immutable after creation — renames go through delete + recreate.
        </p>
      ) : null}
      {nameError ? (
        <p role="alert" style={{ color: "#a00" }}>
          {nameError}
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
        Category
        <input
          aria-label="Category"
          value={draft.category}
          onChange={(e) => set("category", e.target.value)}
          disabled={disabled}
          style={{ width: "100%" }}
        />
      </label>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" disabled={disabled} style={{ cursor: "pointer" }}>
          {saving ? "Saving…" : mode === "create" ? "Create component" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} disabled={disabled} style={{ cursor: "pointer" }}>
          Cancel
        </button>
      </div>
    </form>
  );
}
