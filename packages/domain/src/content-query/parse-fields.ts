/** `fields` selection and `populate` placeholder (FR-019, FR-020, research R-09). */
import type { SchemaDescriptor, ValidationIssue } from "./types.js";
import { fieldCapabilities, asList } from "./operators.js";
import { SYSTEM_FIELDS, isSystemField } from "./system-fields.js";

export function parseFields(raw: unknown, schema: SchemaDescriptor, issues: ValidationIssue[]): string[] | null {
  if (raw === undefined) return null;
  let names: string[];
  if (typeof raw === "string") {
    names = raw.split(",");
  } else {
    const list = asList(raw);
    if (!list || !list.every((e) => typeof e === "string")) {
      issues.push({ path: ["fields"], message: "fields expects a string or a list of field names" });
      return null;
    }
    names = (list as string[]).flatMap((e) => e.split(","));
  }
  const out: string[] = [];
  names.map((n) => n.trim()).forEach((name, i) => {
    const path = ["fields", String(i)];
    if (name === "") {
      issues.push({ path, message: "Empty field name" });
      return;
    }
    if (isSystemField(name)) {
      if (!SYSTEM_FIELDS[name].selectable) issues.push({ path, message: `Field "${name}" cannot be selected` });
      else if (!out.includes(name)) out.push(name);
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(schema.fields, name)) {
      issues.push({ path, message: `Invalid field "${name}": not a field of "${schema.slug}"` });
      return;
    }
    const type = String(schema.fields[name]);
    if (!fieldCapabilities(type).selectable) {
      issues.push({ path, message: `Field "${name}" of type "${type}" cannot be selected with fields (use populate)` });
      return;
    }
    if (!out.includes(name)) out.push(name);
  });
  return out;
}

/** Shape-only check: populate is accepted in any Strapi form but not expanded. */
export function parsePopulate(raw: unknown, issues: ValidationIssue[]): boolean {
  if (raw === undefined) return false;
  if (!validPopulate(raw, 0)) {
    issues.push({ path: ["populate"], message: "Invalid populate value" });
    return false;
  }
  return true;
}

function validPopulate(v: unknown, depth: number): boolean {
  if (depth > 8) return false;
  if (typeof v === "string") return v.trim() !== "";
  const list = asList(v);
  if (list) return list.length > 0 && list.every((e) => typeof e === "string" && e.trim() !== "");
  if (v !== null && typeof v === "object") {
    const keys = Object.keys(v);
    return keys.length > 0 && keys.every((k) => validPopulate((v as Record<string, unknown>)[k], depth + 1));
  }
  return false;
}
