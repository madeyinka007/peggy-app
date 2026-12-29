/** `sort` → SortKey[] (FR-013..FR-015, research R-07). */
import type { SchemaDescriptor, SortKey, ValidationIssue } from "./types.js";
import { fieldCapabilities, asList } from "./operators.js";
import { SYSTEM_FIELDS, isSystemField } from "./system-fields.js";

export const DEFAULT_SORT: SortKey = {
  field: { source: "system", name: "createdAt", type: "datetime" },
  valueKind: "datetime",
  direction: "asc",
};

const ENTRY_RE = /^([^:\s]+)(?::(asc|desc))?$/i;

export function parseSort(raw: unknown, schema: SchemaDescriptor, issues: ValidationIssue[]): SortKey[] {
  if (raw === undefined) return [DEFAULT_SORT];
  let entries: string[];
  if (typeof raw === "string") {
    entries = raw.split(",");
  } else {
    const list = asList(raw);
    if (!list || !list.every((e) => typeof e === "string")) {
      issues.push({ path: ["sort"], message: "sort expects a string or a list of strings" });
      return [DEFAULT_SORT];
    }
    entries = (list as string[]).flatMap((e) => e.split(","));
  }
  entries = entries.map((e) => e.trim());
  if (entries.length > schema.limits.maxSortKeys) {
    issues.push({ path: ["sort"], message: `sort accepts at most ${schema.limits.maxSortKeys} keys` });
    return [DEFAULT_SORT];
  }
  const keys: SortKey[] = [];
  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    const path = ["sort", String(i)];
    const m = ENTRY_RE.exec(entry);
    if (!m || !m[1]) {
      issues.push({ path, message: `Invalid sort entry "${entry}" (expected field or field:asc|desc)` });
      return;
    }
    const name = m[1];
    const direction = (m[2] ?? "asc").toLowerCase() as "asc" | "desc";
    if (seen.has(name)) {
      issues.push({ path, message: `Duplicate sort key "${name}"` });
      return;
    }
    seen.add(name);
    if (isSystemField(name)) {
      const spec = SYSTEM_FIELDS[name];
      if (!spec.sortable) {
        issues.push({ path, message: `Field "${name}" is not sortable` });
        return;
      }
      keys.push({ field: { source: "system", name, type: spec.valueKind }, valueKind: spec.valueKind, direction });
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(schema.fields, name)) {
      issues.push({ path, message: `Invalid sort field "${name}": not a field of "${schema.slug}"` });
      return;
    }
    const type = String(schema.fields[name]);
    const caps = fieldCapabilities(type);
    if (!caps.sortable || !caps.valueKind) {
      issues.push({ path, message: `Field "${name}" of type "${type}" is not sortable` });
      return;
    }
    keys.push({ field: { source: "content", name, type }, valueKind: caps.valueKind, direction });
  });
  return keys.length > 0 ? keys : [DEFAULT_SORT];
}
