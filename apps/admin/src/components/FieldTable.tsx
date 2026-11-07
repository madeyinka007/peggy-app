"use client";

/**
 * Registry field table (T103 — extracted verbatim from
 * app/content-types/page.tsx). Renders name / type / required / localized /
 * unique / details columns from RegistryField rows. Optional per-row action
 * callbacks render an Actions column; when absent the table is the plain
 * read view (no behavior change for existing callers).
 */
import type { RegistryField } from "@/lib/types";

function flag(v: boolean): string {
  return v ? "Yes" : "—";
}

/** Relation target + on-delete policy from the free-form relationConfig. */
function relationDetail(field: RegistryField): string {
  const cfg = (field.relationConfig ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["target", "targetContentType", "targetType", "type"]) {
    if (typeof cfg[key] === "string" && cfg[key]) {
      parts.push(`target: ${cfg[key]}`);
      break;
    }
  }
  for (const key of ["onDelete", "on_delete", "deletePolicy"]) {
    if (typeof cfg[key] === "string" && cfg[key]) {
      parts.push(`on delete: ${cfg[key]}`);
      break;
    }
  }
  if (parts.length === 0 && Object.keys(cfg).length > 0) {
    try {
      return JSON.stringify(cfg);
    } catch {
      return "relation";
    }
  }
  return parts.length > 0 ? parts.join(" · ") : "relation";
}

function configDetail(label: string, cfg: Record<string, unknown> | null): string | null {
  if (!cfg || Object.keys(cfg).length === 0) return null;
  const idKeys = ["componentId", "component", "components", "allowedComponents"];
  for (const k of idKeys) {
    const v = cfg[k];
    if (typeof v === "string" && v) return `${label}: ${v}`;
    if (Array.isArray(v) && v.length > 0) return `${label}: ${v.join(", ")}`;
  }
  try {
    return `${label}: ${JSON.stringify(cfg)}`;
  } catch {
    return label;
  }
}

function enumDetail(field: RegistryField): string | null {
  const v = (field.validation ?? {}) as Record<string, unknown>;
  const opts = Array.isArray(v.options) ? v.options : Array.isArray(v.enum) ? v.enum : null;
  if (!opts) return null;
  return `options: ${opts.map(String).join(", ")}`;
}

/** One-line detail for the field table: relation policy, component/media refs, or enum options. */
function fieldDetail(f: RegistryField): string {
  if (f.fieldType === "relation") return relationDetail(f);
  if (f.fieldType === "enumeration") return enumDetail(f) ?? "—";
  return (
    configDetail("component", (f.componentConfig ?? {}) as Record<string, unknown>) ??
    configDetail("allowed", (f.dynamiczoneConfig ?? {}) as Record<string, unknown>) ??
    configDetail("media", (f.mediaConfig ?? {}) as Record<string, unknown>) ??
    "—"
  );
}

export interface FieldRowActions {
  onEdit?: ((field: RegistryField) => void) | undefined;
  onDelete?: ((field: RegistryField) => void) | undefined;
  onMoveUp?: ((field: RegistryField) => void) | undefined;
  onMoveDown?: ((field: RegistryField) => void) | undefined;
}

export interface FieldTableProps {
  fields: RegistryField[];
  actions?: FieldRowActions | undefined;
}

export function FieldTable({ fields, actions }: FieldTableProps) {
  const ordered = [...fields].sort((a, b) => a.sortOrder - b.sortOrder);
  if (ordered.length === 0) return <p style={{ color: "#555" }}>No fields defined.</p>;
  const showActions =
    actions != null &&
    (actions.onEdit != null ||
      actions.onDelete != null ||
      actions.onMoveUp != null ||
      actions.onMoveDown != null);
  return (
    <table style={{ borderCollapse: "collapse", width: "100%" }}>
      <thead>
        <tr>
          {["Name", "Type", "Required", "Localized", "Unique", "Details"].map((h) => (
            <th key={h} style={{ textAlign: "left", borderBottom: "2px solid #ccc", padding: "0.4rem" }}>
              {h}
            </th>
          ))}
          {showActions ? (
            <th style={{ textAlign: "left", borderBottom: "2px solid #ccc", padding: "0.4rem" }}>
              Actions
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {ordered.map((f, i) => {
          return (
            <tr key={f.id} style={{ borderBottom: "1px solid #eee" }}>
              <td style={{ padding: "0.4rem" }}>
                {f.label ?? f.name}
                {f.label ? <span style={{ color: "#777" }}> ({f.name})</span> : null}
              </td>
              <td style={{ padding: "0.4rem" }}>
                <code>{f.fieldType}</code>
              </td>
              <td style={{ padding: "0.4rem" }}>{flag(f.required)}</td>
              <td style={{ padding: "0.4rem" }}>{flag(f.localized)}</td>
              <td style={{ padding: "0.4rem" }}>{f.uniqueScope ?? "—"}</td>
              <td style={{ padding: "0.4rem", fontSize: "0.9rem" }}>{fieldDetail(f)}</td>
              {showActions ? (
                <td style={{ padding: "0.4rem", whiteSpace: "nowrap" }}>
                  {actions?.onMoveUp ? (
                    <button
                      type="button"
                      aria-label={`Move ${f.name} up`}
                      onClick={() => actions.onMoveUp?.(f)}
                      disabled={i === 0}
                      style={{ cursor: "pointer", marginRight: "0.35rem" }}
                    >
                      ↑
                    </button>
                  ) : null}
                  {actions?.onMoveDown ? (
                    <button
                      type="button"
                      aria-label={`Move ${f.name} down`}
                      onClick={() => actions.onMoveDown?.(f)}
                      disabled={i === ordered.length - 1}
                      style={{ cursor: "pointer", marginRight: "0.35rem" }}
                    >
                      ↓
                    </button>
                  ) : null}
                  {actions?.onEdit ? (
                    <button
                      type="button"
                      onClick={() => actions.onEdit?.(f)}
                      style={{ cursor: "pointer", marginRight: "0.35rem" }}
                    >
                      Edit
                    </button>
                  ) : null}
                  {actions?.onDelete ? (
                    <button type="button" onClick={() => actions.onDelete?.(f)} style={{ cursor: "pointer" }}>
                      Remove
                    </button>
                  ) : null}
                </td>
              ) : null}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
