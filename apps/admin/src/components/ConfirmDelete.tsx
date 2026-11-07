"use client";

/**
 * Delete confirmation dialog (T102/US1-3).
 * Shared by type / component / field deletes. Copy differs by target kind:
 * types and components are deleted irreversibly (no soft-delete server-side —
 * R-07-03), while fields are deprecated, not dropped (deleteField keeps the
 * row listed and bumps the version). An optional server refusal message
 * (e.g. FK-restrict on types with documents, "referenced" on components)
 * renders in place of the confirm buttons once set.
 */

export type ConfirmDeleteTarget = "type" | "component" | "field";

export interface ConfirmDeleteProps {
  target: ConfirmDeleteTarget;
  /** Display name of the entry being deleted. */
  name: string;
  /** Set after a failed delete attempt — replaces buttons with the refusal. */
  refusal?: string | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const COPY: Record<ConfirmDeleteTarget, { title: string; body: string }> = {
  type: {
    title: "Delete content type?",
    body: "This permanently deletes the type definition. There is no soft-delete and no undo. Types that still have documents cannot be deleted — the delete will be refused and the type left in place.",
  },
  component: {
    title: "Delete component?",
    body: "This permanently deletes the component definition. There is no undo. Components still referenced by any field cannot be deleted — the delete will be refused and the component left in place.",
  },
  field: {
    title: "Remove field?",
    body: "The field is deprecated, not dropped: its row stays listed in the schema and the schema version still advances. Existing document payloads keep their values under the old key until edited. There is no undo.",
  },
};

export function ConfirmDelete({ target, name, refusal, busy, onConfirm, onCancel }: ConfirmDeleteProps) {
  const copy = COPY[target];
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={copy.title}
      style={{
        border: "1px solid #ccc",
        borderRadius: 6,
        padding: "1rem 1.25rem",
        maxWidth: 560,
        background: "#fff",
      }}
    >
      <h2 style={{ marginTop: 0 }}>{copy.title}</h2>
      <p>
        <code>{name}</code>
      </p>
      <p style={{ color: "#555" }}>{copy.body}</p>
      {refusal ? (
        <div>
          <p role="alert" style={{ color: "#a00" }}>
            Delete refused: {refusal}
          </p>
          <button type="button" onClick={onCancel} style={{ cursor: "pointer" }}>
            Close
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", gap: "0.75rem" }}>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            style={{ cursor: busy ? "default" : "pointer" }}
          >
            {busy ? "Deleting…" : target === "field" ? "Remove field" : `Delete ${target}`}
          </button>
          <button type="button" onClick={onCancel} disabled={busy} style={{ cursor: "pointer" }}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
