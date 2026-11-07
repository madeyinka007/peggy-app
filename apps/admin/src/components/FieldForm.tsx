"use client";

/**
 * Field create/edit form (T109/US2).
 * Owner-agnostic: `{ kind: 'content-type' | 'component', id }` selects the
 * client fns. Name + label + 16-type select + required/localized/searchable +
 * uniqueScope + defaultValue JSON textarea + sortOrder display (managed by
 * reorder, FR-106) + `validation`/`relationConfig`/`componentConfig`/
 * `dynamiczoneConfig`/`mediaConfig` JSON textareas with client-side JSON
 * validation. Enumeration options read from `validation.options`
 * (T009-verified key); a preset hint suggests the shape.
 * Create: 422 reserved-name/invalid-type maps inline onto name/type inputs;
 * payload preserved. Edit (R-07-02): reserved names blocked client-side via
 * `RESERVED_FIELD_NAMES`; changing `fieldType` requires an explicit confirm
 * warning that existing document payloads keep old values (no migration).
 * 403 ⇒ inline "not permitted" banner via ErrorState; 401 ⇒ draft-stash +
 * login redirect (R-07) via onUnauthorized. Edit mode optionally takes
 * `versionAtOpen` for the Slice 6 mid-edit warn-and-revalidate check.
 */
import { useState } from "react";
import {
  ApiRequestError,
  createComponentField,
  createContentTypeField,
  getComponent,
  getContentType,
  updateComponentField,
  updateField,
  type CreateFieldInput,
} from "@/lib/api-client";
import { ErrorState } from "./ErrorState";
import {
  RESERVED_FIELD_NAMES,
  isUnauthorized,
  type FieldDraft,
  type FieldOwner,
  type FieldType,
  type RegistryField,
} from "@/lib/types";

export const FIELD_TYPES: readonly FieldType[] = [
  "text",
  "richtext",
  "markdown",
  "number",
  "boolean",
  "date",
  "datetime",
  "time",
  "json",
  "email",
  "uid",
  "enumeration",
  "media",
  "relation",
  "component",
  "dynamiczone",
] as const;

export const UNIQUE_SCOPES = ["", "per_locale", "global"] as const;

export interface FieldFormProps {
  owner: FieldOwner;
  mode: "create" | "edit";
  /** Required in edit mode — seeds the draft and supplies the field id. */
  initial?: RegistryField | undefined;
  /** Restored stash after a 401 redirect (R-07) — takes precedence over `initial`. */
  initialDraft?: FieldDraft | undefined;
  busy?: boolean;
  /** The saved field row; the parent re-reads the owner for the version receipt. */
  onSuccess: (saved: RegistryField) => void;
  onCancel: () => void;
  /** Called with the in-memory draft on 401 instead of showing an error (R-07). */
  onUnauthorized?: ((draft: FieldDraft) => void) | undefined;
  /** Permission string named in the 403 notice (always the owner's `*.update`). */
  requiredPermission?: string | undefined;
  /** Owner's activeSchemaVersion when the form opened — edit mode re-checks
   * it before saving (Slice 6 mid-edit pattern): on mismatch the save aborts
   * with a warn-and-revalidate banner and the baseline advances, so a second
   * save after review proceeds. */
  versionAtOpen?: number | undefined;
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return "";
  }
}

function blankDraft(owner: FieldOwner, sortOrder: number): FieldDraft {
  return {
    owner,
    name: "",
    label: "",
    fieldType: "text",
    required: false,
    localized: false,
    searchable: false,
    uniqueScope: "",
    defaultValue: "",
    sortOrder,
    validationText: "",
    relationConfigText: "",
    componentConfigText: "",
    dynamiczoneConfigText: "",
    mediaConfigText: "",
  };
}

function fromRegistry(owner: FieldOwner, f: RegistryField): FieldDraft {
  return {
    owner,
    fieldId: f.id,
    name: f.name,
    label: f.label ?? "",
    fieldType: f.fieldType,
    required: f.required,
    localized: f.localized,
    searchable: f.searchable,
    uniqueScope: f.uniqueScope ?? "",
    defaultValue: stringify(f.defaultValue),
    sortOrder: f.sortOrder,
    validationText: stringify(f.validation && Object.keys(f.validation).length > 0 ? f.validation : ""),
    relationConfigText: stringify(f.relationConfig),
    componentConfigText: stringify(f.componentConfig),
    dynamiczoneConfigText: stringify(f.dynamiczoneConfig),
    mediaConfigText: stringify(f.mediaConfig),
  };
}

/** Parse empty-string-allowed JSON text; returns { ok, value?, error? }. */
function parseJsonField(text: string): { ok: true; value: Record<string, unknown> | unknown } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { ok: false, error: "Invalid JSON — fix the syntax before saving." };
  }
}

/** Map a server error onto the field it names, else null (banner). */
function fieldForError(message: string): "name" | "fieldType" | null {
  const m = message.toLowerCase();
  if (m.includes("reserved")) return "name";
  if (m.includes("invalid field type")) return "fieldType";
  if (m.includes("duplicate") || (m.includes("name") && !m.includes("field type"))) return "name";
  return null;
}

const CONFIG_FIELDS = [
  { key: "validationText", label: "Validation (JSON)", hint: 'Enumeration preset: {"options": ["draft", "review"]}' },
  { key: "relationConfigText", label: "Relation config (JSON)", hint: null },
  { key: "componentConfigText", label: "Component config (JSON)", hint: null },
  { key: "dynamiczoneConfigText", label: "Dynamic zone config (JSON)", hint: null },
  { key: "mediaConfigText", label: "Media config (JSON)", hint: null },
] as const;

export function FieldForm({
  owner,
  mode,
  initial,
  initialDraft,
  busy,
  onSuccess,
  onCancel,
  onUnauthorized,
  requiredPermission,
  versionAtOpen,
}: FieldFormProps) {
  const [draft, setDraft] = useState<FieldDraft>(() =>
    initialDraft ?? (mode === "edit" && initial ? fromRegistry(owner, initial) : blankDraft(owner, 0)),
  );
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [typeError, setTypeError] = useState<string | null>(null);
  const [jsonErrors, setJsonErrors] = useState<Record<string, string>>({});
  // R-07-02: fieldType change on an existing field requires explicit confirm.
  const [typeChangeArmed, setTypeChangeArmed] = useState(false);
  // Mid-edit version baseline (Slice 6 pattern); advances on warn so a
  // second save after review proceeds.
  const [baseline, setBaseline] = useState<number | undefined>(versionAtOpen);

  const editing = mode === "edit";
  const typeChanged = editing && initial != null && draft.fieldType !== initial.fieldType;

  function set<K extends keyof FieldDraft>(key: K, value: FieldDraft[K]): void {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function buildInput(): { input?: CreateFieldInput; jsonError?: { key: string; message: string } } {
    const json: Record<string, unknown> = {};
    // Cleared textareas: omitted on create (server defaults apply), explicit
    // clears on edit (updateField spreads the patch, so omission would keep
    // the old value). validation is NOT NULL — its clear value is {}.
    const pairs: Array<[inputKey: string, text: string, clearValue: unknown]> = [
      ["validation", draft.validationText, {}],
      ["relationConfig", draft.relationConfigText, null],
      ["componentConfig", draft.componentConfigText, null],
      ["dynamiczoneConfig", draft.dynamiczoneConfigText, null],
      ["mediaConfig", draft.mediaConfigText, null],
      // defaultValue is unknown-typed (not necessarily an object).
    ];
    for (const [inputKey, text, clearValue] of pairs) {
      const parsed = parseJsonField(text);
      if (!parsed.ok) {
        const draftKey = `${inputKey}Text`;
        return { jsonError: { key: draftKey, message: parsed.error } };
      }
      if (parsed.value !== undefined) json[inputKey] = parsed.value as Record<string, unknown>;
      else if (editing) json[inputKey] = clearValue;
    }
    let defaultValue: unknown;
    if (draft.defaultValue.trim() !== "") {
      try {
        defaultValue = JSON.parse(draft.defaultValue.trim()) as unknown;
      } catch {
        return { jsonError: { key: "defaultValue", message: "Invalid JSON — fix the syntax before saving." } };
      }
    } else if (editing) {
      defaultValue = null;
    }
    const input: CreateFieldInput = {
      name: draft.name.trim(),
      label: draft.label.trim() === "" ? (editing ? null : undefined) : draft.label.trim(),
      fieldType: draft.fieldType,
      required: draft.required,
      uniqueScope: draft.uniqueScope === "" ? null : draft.uniqueScope,
      localized: draft.localized,
      searchable: draft.searchable,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...json,
    };
    return { input };
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    setNameError(null);
    setTypeError(null);
    setJsonErrors({});
    try {
      // R-07-02: reserved names blocked client-side on rename (updateField
      // performs no server-side reserved/type validation).
      if (editing && RESERVED_FIELD_NAMES.has(draft.name.trim())) {
        setNameError(
          `Reserved field name: ${draft.name.trim()}. Renames to reserved names are blocked client-side (server validates on create only).`,
        );
        return;
      }
      // R-07-02: fieldType change requires explicit confirm.
      if (typeChanged && !typeChangeArmed) {
        setTypeError(
          "Changing the field type keeps existing document payloads under the old shape (no migration). Confirm to proceed.",
        );
        return;
      }
      // Mid-edit version check (Slice 6 pattern): re-read the owner and
      // compare activeSchemaVersion against the snapshot at open. On
      // mismatch the save aborts with a warning and the baseline advances,
      // so a second save after review proceeds; the payload is kept.
      if (editing && baseline !== undefined) {
        let freshVersion: unknown;
        try {
          const fresh =
            owner.kind === "content-type"
              ? await getContentType(owner.id)
              : await getComponent(owner.id);
          freshVersion = (fresh as { activeSchemaVersion?: unknown }).activeSchemaVersion;
        } catch (err) {
          if (isUnauthorized(err) && onUnauthorized) {
            onUnauthorized(draft);
            return;
          }
          const message = err instanceof ApiRequestError ? err.message : String(err);
          setBanner(`Could not re-read the schema before saving: ${message}. Your input was kept — try again.`);
          return;
        }
        if (typeof freshVersion === "number" && freshVersion !== baseline) {
          setBaseline(freshVersion);
          setBanner(
            `The schema changed while you were editing (v${baseline} → v${freshVersion}). Your input was kept — review before saving again.`,
          );
          return;
        }
      }
      const built = buildInput();
      if (built.jsonError) {
        setJsonErrors({ [built.jsonError.key]: built.jsonError.message });
        return;
      }
      const input = built.input!;
      let saved: RegistryField;
      if (mode === "create") {
        saved =
          owner.kind === "content-type"
            ? await createContentTypeField(owner.id, input)
            : await createComponentField(owner.id, input);
      } else {
        const fieldId = initial!.id;
        saved =
          owner.kind === "content-type"
            ? await updateField(owner.id, fieldId, input)
            : await updateComponentField(owner.id, fieldId, input);
      }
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
      if (field === "name") setNameError(message);
      else if (field === "fieldType") setTypeError(message);
      else setBanner(message);
    } finally {
      setSaving(false);
    }
  }

  const disabled = saving || busy;
  const inputStyle = { display: "block", marginBottom: "0.75rem", width: "100%", maxWidth: 480 } as const;

  return (
    <form
      aria-label={mode === "create" ? "New field" : "Edit field"}
      onSubmit={(e) => void handleSubmit(e)}
    >
      <h2 style={{ marginTop: 0 }}>{mode === "create" ? "New field" : "Edit field"}</h2>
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
      {nameError ? (
        <p role="alert" style={{ color: "#a00" }}>
          {nameError}
        </p>
      ) : null}
      <label style={inputStyle}>
        Label
        <input
          aria-label="Label"
          value={draft.label}
          onChange={(e) => set("label", e.target.value)}
          disabled={disabled}
          style={{ width: "100%" }}
        />
      </label>
      <label style={inputStyle}>
        Field type
        <select
          aria-label="Field type"
          value={draft.fieldType}
          onChange={(e) => {
            set("fieldType", e.target.value);
            setTypeChangeArmed(false);
          }}
          disabled={disabled}
          style={{ width: "100%" }}
        >
          {FIELD_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {typeError ? (
        <div role="alert" style={{ color: "#a00", marginBottom: "0.75rem" }}>
          <p style={{ margin: "0 0 0.5rem" }}>{typeError}</p>
          {typeChanged && !typeChangeArmed ? (
            <button
              type="button"
              onClick={() => setTypeChangeArmed(true)}
              disabled={disabled}
              style={{ cursor: "pointer" }}
            >
              Confirm type change
            </button>
          ) : null}
        </div>
      ) : null}
      <label style={{ display: "block", marginBottom: "0.5rem" }}>
        <input
          type="checkbox"
          checked={draft.required}
          onChange={(e) => set("required", e.target.checked)}
          disabled={disabled}
        />{" "}
        Required
      </label>
      <label style={{ display: "block", marginBottom: "0.5rem" }}>
        <input
          type="checkbox"
          checked={draft.localized}
          onChange={(e) => set("localized", e.target.checked)}
          disabled={disabled}
        />{" "}
        Localized (i18n)
      </label>
      <label style={{ display: "block", marginBottom: "0.75rem" }}>
        <input
          type="checkbox"
          checked={draft.searchable}
          onChange={(e) => set("searchable", e.target.checked)}
          disabled={disabled}
        />{" "}
        Searchable
      </label>
      <label style={inputStyle}>
        Unique scope
        <select
          aria-label="Unique scope"
          value={draft.uniqueScope}
          onChange={(e) => set("uniqueScope", e.target.value)}
          disabled={disabled}
          style={{ width: "100%" }}
        >
          <option value="">None</option>
          <option value="per_locale">Per locale</option>
          <option value="global">Global</option>
        </select>
      </label>
      <label style={inputStyle}>
        Default value (JSON)
        <textarea
          aria-label="Default value (JSON)"
          value={draft.defaultValue}
          onChange={(e) => set("defaultValue", e.target.value)}
          disabled={disabled}
          rows={3}
          spellCheck={false}
          style={{ width: "100%", fontFamily: "monospace" }}
        />
      </label>
      {jsonErrors["defaultValue"] ? (
        <p role="alert" style={{ color: "#a00" }}>
          {jsonErrors["defaultValue"]}
        </p>
      ) : null}
      {CONFIG_FIELDS.map(({ key, label, hint }) => (
        <div key={key} style={inputStyle}>
          <label>
            {label}
            <textarea
              aria-label={label}
              value={draft[key]}
              onChange={(e) => set(key, e.target.value)}
              disabled={disabled}
              rows={3}
              spellCheck={false}
              style={{ width: "100%", fontFamily: "monospace" }}
            />
          </label>
          {hint ? <p style={{ color: "#555", fontSize: "0.85rem", margin: "0.25rem 0 0" }}>{hint}</p> : null}
          {jsonErrors[key] ? (
            <p role="alert" style={{ color: "#a00" }}>
              {jsonErrors[key]}
            </p>
          ) : null}
        </div>
      ))}
      <p style={{ color: "#555" }}>
        Sort order: <code>{draft.sortOrder}</code> (managed by move up/down, not editable here)
      </p>
      <div style={{ display: "flex", gap: "0.75rem" }}>
        <button type="submit" disabled={disabled} style={{ cursor: "pointer" }}>
          {saving ? "Saving…" : mode === "create" ? "Create field" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} disabled={disabled} style={{ cursor: "pointer" }}>
          Cancel
        </button>
      </div>
    </form>
  );
}
