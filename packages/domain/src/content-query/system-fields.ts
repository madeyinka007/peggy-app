import type { SystemFieldName, ValueKind } from "./types.js";

/** System fields exposed on every item (research R-06). */
export interface SystemFieldSpec {
  name: SystemFieldName;
  valueKind: ValueKind;
  filterable: boolean;
  sortable: boolean;
  selectable: boolean;
  /** Restricts the operator set (documentId: identity operators only). */
  operators?: readonly string[];
}

export const SYSTEM_FIELDS: Record<SystemFieldName, SystemFieldSpec> = {
  id: { name: "id", valueKind: "uuid", filterable: false, sortable: false, selectable: true },
  documentId: {
    name: "documentId", valueKind: "uuid", filterable: true, sortable: true, selectable: true,
    operators: ["$eq", "$ne", "$in", "$notIn", "$null", "$notNull"],
  },
  createdAt: { name: "createdAt", valueKind: "datetime", filterable: true, sortable: true, selectable: true },
  updatedAt: { name: "updatedAt", valueKind: "datetime", filterable: true, sortable: true, selectable: true },
  publishedAt: { name: "publishedAt", valueKind: "datetime", filterable: true, sortable: true, selectable: true },
  locale: { name: "locale", valueKind: "text", filterable: true, sortable: true, selectable: true },
};

/** Always present in a projected item. */
export const ALWAYS_SELECTED: readonly SystemFieldName[] = ["id", "documentId"];

export function isSystemField(name: string): name is SystemFieldName {
  return Object.prototype.hasOwnProperty.call(SYSTEM_FIELDS, name);
}
