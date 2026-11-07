"use client";

/**
 * Content-type registry browser + builder (T027/US3 read views, T105/US1 type
 * mutations). List of collections/singles/components plus a per-type field
 * table; builder actions (new/edit/delete type) render TypeForm/ConfirmDelete
 * driven by the `action` search param. All rendered from
 * `GET /api/v1/content-types[/:id]` + `GET /api/v1/components` at visit time
 * — refetch on every visit so registry edits appear with no rebuild.
 * Gated on section permission per the US4 guard; per-action gating via can()
 * (T107/US4 gating matrix): missing permission hides the action; attempted
 * mutation 403 ⇒ inline "not permitted" notice via ErrorState; logged-out
 * builder URL ⇒ RouteGuard redirect; 401 mid-mutation ⇒ stash
 * TypeDraft in memory, redirect returnTo, restore post-login.
 * Field actions (T110/US2): add/edit/remove buttons on the type detail's
 * FieldTable gated on can('content-type.update'); remove flows through
 * ConfirmDelete with deprecation copy; move up/down swaps sortOrder via
 * updateField and re-reads; every mutation re-reads the owner so the new
 * activeSchemaVersion displays; edit-field carries versionAtOpen for the
 * Slice 6 mid-edit warn-and-revalidate.
 * Component actions (T113/US3): New component button + edit/delete gated on
 * can('component.create'/'update'/'delete'); component detail reuses FieldForm
 * with { kind: 'component', id } via the component-scoped client fns; delete
 * refusal (409 "referenced by fields") renders with the reference named via
 * the ConfirmDelete refusal slot; 401/403 handled per the T107 matrix;
 * version receipts from component-scoped bumps.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { ErrorState, EmptyState, LoadingState } from "@/components/ErrorState";
import { ComponentForm } from "@/components/ComponentForm";
import { FieldForm } from "@/components/FieldForm";
import { FieldTable, type FieldRowActions } from "@/components/FieldTable";
import { RouteGuard } from "@/components/RouteGuard";
import { TypeForm } from "@/components/TypeForm";
import { ApiRequestError, createComponent, deleteComponent, deleteContentType, deleteContentTypeField, deleteComponentField, getComponent, getContentType, listComponents, listContentTypes, updateComponent, updateComponentField, updateField } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { isUnauthorized, type ComponentDraft, type FieldDraft, type RegistryComponent, type RegistryField, type RegistryView, type TypeDraft } from "@/lib/types";

function TypeDetail({
  entry,
  onEdit,
  onDelete,
  onAddField,
  fieldActions,
  fieldActionError,
}: {
  entry: { kind: string; type: RegistryView };
  onEdit: (() => void) | null;
  onDelete: (() => void) | null;
  onAddField: (() => void) | null;
  fieldActions: FieldRowActions | null;
  fieldActionError: unknown;
}) {
  const { type } = entry;
  return (
    <section aria-label="Type detail" style={{ marginTop: "1rem" }}>
      <h2>
        {type.displayName ?? type.name}{" "}
        <span style={{ fontWeight: 400, fontSize: "0.9rem", color: "#555" }}>({type.kind})</span>
      </h2>
      {onEdit || onDelete || onAddField ? (
        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.5rem" }}>
          {onEdit ? (
            <button type="button" onClick={onEdit} style={{ cursor: "pointer" }}>
              Edit type
            </button>
          ) : null}
          {onDelete ? (
            <button type="button" onClick={onDelete} style={{ cursor: "pointer" }}>
              Delete type
            </button>
          ) : null}
          {onAddField ? (
            <button type="button" onClick={onAddField} style={{ cursor: "pointer" }}>
              Add field
            </button>
          ) : null}
        </div>
      ) : null}
      {type.description ? <p style={{ color: "#555" }}>{type.description}</p> : null}
      <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.25rem 1rem", maxWidth: 480 }}>
        <dt>Slug</dt>
        <dd style={{ margin: 0 }}>
          <code>{type.collectionSlug}</code>
        </dd>
        <dt>Draft &amp; publish</dt>
        <dd style={{ margin: 0 }}>{type.hasDraftPublish ? "Enabled" : "Disabled"}</dd>
        <dt>Localized (i18n)</dt>
        <dd style={{ margin: 0 }}>{type.isLocalized ? "Yes" : "No"}</dd>
        <dt>Schema version</dt>
        <dd style={{ margin: 0 }}>v{type.activeSchemaVersion}</dd>
      </dl>
      <h3>Fields ({type.fields.length})</h3>
      {fieldActionError ? <ErrorState error={fieldActionError} /> : null}
      <FieldTable fields={type.fields} actions={fieldActions ?? undefined} />
    </section>
  );
}

function ComponentDetail({
  component,
  onEdit,
  onDelete,
  onAddField,
  fieldActions,
  fieldActionError,
}: {
  component: RegistryComponent;
  onEdit: (() => void) | null;
  onDelete: (() => void) | null;
  onAddField: (() => void) | null;
  fieldActions: FieldRowActions | null;
  fieldActionError: unknown;
}) {
  return (
    <section aria-label="Component detail" style={{ marginTop: "1rem" }}>
      <h2>
        {component.displayName ?? component.name}{" "}
        <span style={{ fontWeight: 400, fontSize: "0.9rem", color: "#555" }}>(component)</span>
      </h2>
      {onEdit || onDelete || onAddField ? (
        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.5rem" }}>
          {onEdit ? (
            <button type="button" onClick={onEdit} style={{ cursor: "pointer" }}>
              Edit component
            </button>
          ) : null}
          {onDelete ? (
            <button type="button" onClick={onDelete} style={{ cursor: "pointer" }}>
              Delete component
            </button>
          ) : null}
          {onAddField ? (
            <button type="button" onClick={onAddField} style={{ cursor: "pointer" }}>
              Add field
            </button>
          ) : null}
        </div>
      ) : null}
      {component.category ? <p style={{ color: "#555" }}>Category: {component.category}</p> : null}
      <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.25rem 1rem", maxWidth: 480 }}>
        <dt>Schema version</dt>
        <dd style={{ margin: 0 }}>v{component.activeSchemaVersion}</dd>
      </dl>
      <h3>Fields ({component.fields?.length ?? 0})</h3>
      {fieldActionError ? <ErrorState error={fieldActionError} /> : null}
      <FieldTable fields={component.fields ?? []} actions={fieldActions ?? undefined} />
    </section>
  );
}

function stashKeyFor(action: string | null): string {
  return `builder:type-draft:${action ?? "none"}`;
}

function fieldStashKeyFor(action: string | null): string {
  return `builder:field-draft:${action ?? "none"}`;
}

function componentStashKeyFor(action: string | null): string {
  return `builder:component-draft:${action ?? "none"}`;
}

/** Field actions live under the type detail: `field` names the row. */
const NEW_FIELD = "new-field";
const EDIT_FIELD = "edit-field";
const DELETE_FIELD = "delete-field";
const NEW_COMPONENT = "new-component";
const EDIT_COMPONENT = "edit-component";
const DELETE_COMPONENT = "delete-component";

function ContentTypesInner() {
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("type");
  const action = params.get("action");
  const fieldId = params.get("field");
  const { can, stashDraft, takeDraft } = useAuth();

  const [types, setTypes] = useState<RegistryView[]>([]);
  const [components, setComponents] = useState<RegistryComponent[]>([]);
  const [detail, setDetail] = useState<RegistryView | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [detailError, setDetailError] = useState<unknown>(null);
  const [detailNonce, setDetailNonce] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [deleteRefusal, setDeleteRefusal] = useState<string | null>(null);
  const [deleteForbidden, setDeleteForbidden] = useState(false);
  const [restoredDraft, setRestoredDraft] = useState<TypeDraft | undefined>(undefined);
  const [restoredFieldDraft, setRestoredFieldDraft] = useState<FieldDraft | undefined>(undefined);
  const [restoredComponentDraft, setRestoredComponentDraft] = useState<ComponentDraft | undefined>(undefined);
  // Component detail (T113/US3): fetched on demand like the type detail so
  // field CRUD + version receipts work; null while a type is selected.
  const [componentDetail, setComponentDetail] = useState<RegistryComponent | null>(null);
  const [componentDetailLoading, setComponentDetailLoading] = useState(false);
  const [componentDetailError, setComponentDetailError] = useState<unknown>(null);
  const [componentDetailNonce, setComponentDetailNonce] = useState(0);
  const [componentDeleting, setComponentDeleting] = useState(false);
  const [componentRefusal, setComponentRefusal] = useState<string | null>(null);
  const [componentForbidden, setComponentForbidden] = useState(false);
  // Row-level field mutation state (T110): move/reorder errors render inline
  // above the table; delete-field has its own confirm/refusal/forbidden flow.
  const [fieldActionError, setFieldActionError] = useState<unknown>(null);
  const [fieldBusy, setFieldBusy] = useState(false);
  const [fieldRefusal, setFieldRefusal] = useState<string | null>(null);
  const [fieldForbidden, setFieldForbidden] = useState(false);

  // One-shot resume of a builder draft stashed on 401 (R-07 pattern).
  // Keyed by action so a create-draft never seeds an edit form or vice versa;
  // field + component actions use their own namespaces + draft types.
  useEffect(() => {
    if (action === NEW_FIELD || action === EDIT_FIELD) {
      const stashed = takeDraft(fieldStashKeyFor(action)) as FieldDraft | undefined;
      if (stashed) setRestoredFieldDraft(stashed);
      else setRestoredFieldDraft(undefined);
      setRestoredDraft(undefined);
      setRestoredComponentDraft(undefined);
    } else if (action === NEW_COMPONENT || action === EDIT_COMPONENT) {
      const stashed = takeDraft(componentStashKeyFor(action)) as ComponentDraft | undefined;
      if (stashed) setRestoredComponentDraft(stashed);
      else setRestoredComponentDraft(undefined);
      setRestoredDraft(undefined);
      setRestoredFieldDraft(undefined);
    } else {
      const stashed = takeDraft(stashKeyFor(action)) as TypeDraft | undefined;
      if (stashed) setRestoredDraft(stashed);
      else setRestoredDraft(undefined);
      setRestoredFieldDraft(undefined);
      setRestoredComponentDraft(undefined);
    }
    // takeDraft is a one-shot resume; action re-runs on navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  function go(next: { type?: string | null; action?: string | null; field?: string | null }): void {
    const q = new URLSearchParams();
    const t = next.type === undefined ? selected : next.type;
    const a = next.action === undefined ? action : next.action;
    const f = next.field === undefined ? fieldId : next.field;
    if (t) q.set("type", t);
    if (a) q.set("action", a);
    if (f) q.set("field", f);
    const qs = q.toString();
    router.replace(`/content-types/${qs ? `?${qs}` : ""}`);
  }

  // Refetch on every visit so registry edits appear with no rebuild.
  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [t, c] = await Promise.all([listContentTypes(), listComponents()]);
      setTypes(t.data);
      setComponents(c.data);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Re-read list + detail after a mutation so the version shown is the server's. */
  const afterMutation = useCallback(
    async (saved: RegistryView) => {
      await refresh();
      go({ type: saved.id, action: null });
      setDetailNonce((n) => n + 1);
    },
    // go/refresh are stable; selected/action read at call time via closure is stale-safe
    // because afterMutation always navigates explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [refresh],
  );

  function handleUnauthorized(draft: TypeDraft): void {
    stashDraft(stashKeyFor(action), draft);
    const returnTo = `/content-types/?${params.toString()}`;
    router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  function handleFieldUnauthorized(draft: FieldDraft): void {
    stashDraft(fieldStashKeyFor(action), draft);
    const returnTo = `/content-types/?${params.toString()}`;
    router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  function handleComponentUnauthorized(draft: ComponentDraft): void {
    stashDraft(componentStashKeyFor(action), draft);
    const returnTo = `/content-types/?${params.toString()}`;
    router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  /** After a component save: re-read lists + detail, land on the component. */
  async function afterComponentMutation(saved: RegistryComponent): Promise<void> {
    await refresh();
    go({ type: saved.id, action: null, field: null });
    setComponentDetailNonce((n) => n + 1);
  }

  /** Re-read the component detail + keep the list cache coherent after a
   * component-field mutation, so the new activeSchemaVersion displays. */
  const refreshComponentDetail = useCallback(async (id: string) => {
    const fresh = await getComponent(id);
    setComponentDetail(fresh);
    setComponents((cs) => cs.map((c) => (c.id === fresh.id ? { ...c, ...fresh } : c)));
  }, []);

  /** After a component-field save: re-read the owner, return to detail. */
  async function afterComponentFieldMutation(): Promise<void> {
    if (!componentDetail) return;
    await refreshComponentDetail(componentDetail.id);
    go({ action: null, field: null });
  }

  function componentRedirectToLogin(): void {
    const returnTo = `/content-types/?${params.toString()}`;
    router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  function componentForbiddenNotice(permission: string): Error {
    return new Error(`Not permitted: ${permission} is required. The server enforces permissions.`);
  }

  async function handleDeleteComponent(): Promise<void> {
    if (!componentDetail) return;
    setComponentDeleting(true);
    setComponentRefusal(null);
    setComponentForbidden(false);
    try {
      await deleteComponent(componentDetail.id);
      setComponentDetail(null);
      await refresh();
      go({ type: null, action: null, field: null });
    } catch (e) {
      if (isUnauthorized(e)) {
        componentRedirectToLogin();
        return;
      }
      if (e instanceof ApiRequestError && e.status === 403) {
        // Attempted mutation without the permission: inline "not permitted"
        // notice via ErrorState; state uncorrupted.
        setComponentRefusal(null);
        setComponentForbidden(true);
        return;
      }
      // 409 referenced (names the referencing field) + other refusals render
      // in the ConfirmDelete refusal slot; the component stays listed.
      setComponentRefusal(e instanceof Error ? e.message : String(e));
    } finally {
      setComponentDeleting(false);
    }
  }

  /** Swap two adjacent component-field rows' sortOrder (FR-106). */
  async function handleMoveComponentField(field: RegistryField, dir: -1 | 1): Promise<void> {
    if (!componentDetail) return;
    setFieldActionError(null);
    const ordered = [...(componentDetail.fields ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = ordered.findIndex((f) => f.id === field.id);
    const other = ordered[idx + dir];
    if (idx < 0 || !other) return;
    setFieldBusy(true);
    try {
      await updateComponentField(componentDetail.id, field.id, { sortOrder: other.sortOrder });
      await updateComponentField(componentDetail.id, other.id, { sortOrder: field.sortOrder });
      await refreshComponentDetail(componentDetail.id);
    } catch (e) {
      if (isUnauthorized(e)) {
        componentRedirectToLogin();
        return;
      }
      setFieldActionError(
        e instanceof ApiRequestError && e.status === 403
          ? componentForbiddenNotice("component.update")
          : e,
      );
    } finally {
      setFieldBusy(false);
    }
  }

  async function handleDeleteComponentField(field: RegistryField): Promise<void> {
    if (!componentDetail) return;
    setFieldBusy(true);
    setFieldRefusal(null);
    setFieldForbidden(false);
    try {
      await deleteComponentField(componentDetail.id, field.id);
      await refreshComponentDetail(componentDetail.id);
      go({ action: null, field: null });
    } catch (e) {
      if (isUnauthorized(e)) {
        componentRedirectToLogin();
        return;
      }
      if (e instanceof ApiRequestError && e.status === 403) {
        setFieldRefusal(null);
        setFieldForbidden(true);
        return;
      }
      setFieldRefusal(e instanceof Error ? e.message : String(e));
    } finally {
      setFieldBusy(false);
    }
  }

  /** Re-read the owner detail + keep the list cache coherent after a field
   * mutation, so the new activeSchemaVersion displays (no full reload). */
  const refreshDetail = useCallback(async (id: string) => {
    const fresh = await getContentType(id);
    setDetail(fresh);
    setTypes((ts) => ts.map((t) => (t.id === fresh.id ? fresh : t)));
  }, []);

  /** After a field save: re-read the owner, return to the detail view. */
  async function afterFieldMutation(): Promise<void> {
    if (!detail) return;
    await refreshDetail(detail.id);
    go({ action: null, field: null });
  }

  function fieldRedirectToLogin(): void {
    const returnTo = `/content-types/?${params.toString()}`;
    router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  }

  function fieldForbiddenNotice(): Error {
    return new Error("Not permitted: content-type.update is required. The server enforces permissions.");
  }

  /** Swap two adjacent rows' sortOrder (FR-106: order changes only via
   * explicit move actions, never free entry). */
  async function handleMoveField(field: RegistryField, dir: -1 | 1): Promise<void> {
    if (!detail) return;
    setFieldActionError(null);
    const ordered = [...detail.fields].sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = ordered.findIndex((f) => f.id === field.id);
    const other = ordered[idx + dir];
    if (idx < 0 || !other) return;
    setFieldBusy(true);
    try {
      await updateField(detail.id, field.id, { sortOrder: other.sortOrder });
      await updateField(detail.id, other.id, { sortOrder: field.sortOrder });
      await refreshDetail(detail.id);
    } catch (e) {
      if (isUnauthorized(e)) {
        fieldRedirectToLogin();
        return;
      }
      setFieldActionError(
        e instanceof ApiRequestError && e.status === 403 ? fieldForbiddenNotice() : e,
      );
    } finally {
      setFieldBusy(false);
    }
  }

  async function handleDeleteField(field: RegistryField): Promise<void> {
    if (!detail) return;
    setFieldBusy(true);
    setFieldRefusal(null);
    setFieldForbidden(false);
    try {
      await deleteContentTypeField(detail.id, field.id);
      await refreshDetail(detail.id);
      go({ action: null, field: null });
    } catch (e) {
      if (isUnauthorized(e)) {
        fieldRedirectToLogin();
        return;
      }
      if (e instanceof ApiRequestError && e.status === 403) {
        // Attempted mutation without the permission: inline "not permitted"
        // notice via ErrorState; state uncorrupted.
        setFieldRefusal(null);
        setFieldForbidden(true);
        return;
      }
      setFieldRefusal(e instanceof Error ? e.message : String(e));
    } finally {
      setFieldBusy(false);
    }
  }

  async function handleDeleteType(): Promise<void> {
    if (!detail) return;
    setDeleting(true);
    setDeleteRefusal(null);
    setDeleteForbidden(false);
    try {
      await deleteContentType(detail.id);
      setDetail(null);
      await refresh();
      go({ type: null, action: null });
    } catch (e) {
      if (isUnauthorized(e)) {
        const returnTo = `/content-types/?${params.toString()}`;
        router.replace(`/login?returnTo=${encodeURIComponent(returnTo)}`);
        return;
      }
      if (e instanceof ApiRequestError && e.status === 403) {
        // Attempted mutation without the permission: inline "not permitted"
        // notice via ErrorState; the type stays listed, no state corrupted.
        setDeleteRefusal(null);
        setDeleteForbidden(true);
        return;
      }
      // Refusals (e.g. documents present via FK restrict) keep the type listed.
      setDeleteRefusal(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  }

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    // Defer while the registry lists are still loading: with empty lists a
    // component selection would otherwise fall through to a getContentType
    // fetch (live: 404 sets detailError, whose branch renders ahead of the
    // component detail; T114). Re-runs once the lists arrive.
    if (types.length === 0 && components.length === 0) return;
    // A selection matching a known component is not a type: leave the type
    // detail empty so the component branch renders.
    if (components.some((c) => c.id === selected || c.name === selected)) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    const cached = types.find((t) => t.id === selected || t.name === selected);
    if (cached && cached.fields) {
      setDetail(cached);
      return;
    }
    let live = true;
    setDetailLoading(true);
    setDetailError(null);
    getContentType(selected)
      .then((t) => {
        if (live) setDetail(t);
      })
      .catch((e) => {
        if (live) setDetailError(e);
      })
      .finally(() => {
        if (live) setDetailLoading(false);
      });
    return () => {
      live = false;
    };
    // detailNonce re-runs the fetch for the T034 retry action.
    // components is read so the loading/component guards re-run as lists arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, types, components, detailNonce]);

  // Component detail (T113): same visit-time fetch pattern as the type
  // detail. Runs only when the selection is not a content type.
  useEffect(() => {
    if (!selected || detail) {
      if (detail) {
        setComponentDetail(null);
        setComponentDetailError(null);
      }
      return;
    }
    // Defer while the registry lists are still loading (mirrors the type
    // effect above); re-runs once the lists arrive.
    if (types.length === 0 && components.length === 0) return;
    const cached = components.find((c) => c.id === selected || c.name === selected);
    if (cached && cached.fields) {
      setComponentDetail(cached);
      return;
    }
    if (!cached && componentDetail) {
      // Selection matches neither list: clear a stale component view.
      setComponentDetail(null);
      setComponentDetailError(null);
      return;
    }
    if (!cached) return;
    let live = true;
    setComponentDetailLoading(true);
    setComponentDetailError(null);
    getComponent(selected)
      .then((c) => {
        if (live) setComponentDetail(c);
      })
      .catch((e) => {
        if (live) setComponentDetailError(e);
      })
      .finally(() => {
        if (live) setComponentDetailLoading(false);
      });
    return () => {
      live = false;
    };
    // componentDetailNonce re-runs the fetch after component mutations;
    // types is read so the loading guard re-runs once lists arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, detail, components, types, componentDetailNonce]);

  const selectedComponent = !detail && selected
    ? (componentDetail ?? components.find((c) => c.id === selected || c.name === selected) ?? null)
    : null;

  return (
    <main style={{ padding: "1rem 1.5rem", maxWidth: 1100 }}>
      <h1>Content-Types</h1>
      {loading ? (
        <LoadingState label="Loading registry…" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refresh()} />
      ) : (
        <div style={{ display: "flex", gap: "2rem", alignItems: "flex-start" }}>
          <nav aria-label="Registry" style={{ minWidth: 220 }}>
            <h2>Collections &amp; singles</h2>
            {can("content-type.create") ? (
              <button
                type="button"
                onClick={() => go({ type: null, action: "new-type" })}
                style={{ cursor: "pointer", marginBottom: "0.5rem" }}
              >
                New content type
              </button>
            ) : null}
            {types.length === 0 ? <EmptyState title="No content types yet." /> : null}
            <ul style={{ listStyle: "none", padding: 0 }}>
              {types.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => router.replace(`/content-types/?type=${encodeURIComponent(t.id)}`)}
                    style={{ cursor: "pointer", fontWeight: selected === t.id || selected === t.name ? 700 : 400, background: "none", border: "none", padding: "0.25rem 0", textAlign: "left" }}
                  >
                    {t.displayName ?? t.name} <span style={{ color: "#777" }}>({t.kind})</span>
                  </button>
                </li>
              ))}
            </ul>
            <h2>Components</h2>
            {can("component.create") ? (
              <button
                type="button"
                onClick={() => go({ type: null, action: NEW_COMPONENT, field: null })}
                style={{ cursor: "pointer", marginBottom: "0.5rem" }}
              >
                New component
              </button>
            ) : null}
            <ul style={{ listStyle: "none", padding: 0 }}>
              {components.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => router.replace(`/content-types/?type=${encodeURIComponent(c.id)}`)}
                    style={{ cursor: "pointer", fontWeight: selected === c.id || selected === c.name ? 700 : 400, background: "none", border: "none", padding: "0.25rem 0", textAlign: "left" }}
                  >
                    {c.displayName ?? c.name}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div style={{ flex: 1 }}>
            {action === "new-type" ? (
              can("content-type.create") ? (
                <TypeForm
                  mode="create"
                  initialDraft={restoredDraft}
                  onSuccess={(saved) => void afterMutation(saved)}
                  onCancel={() => go({ action: null })}
                  onUnauthorized={handleUnauthorized}
                  requiredPermission="content-type.create"
                />
              ) : (
                <ErrorState error={new Error("Not permitted: content-type.create is required.")} />
              )
            ) : action === NEW_COMPONENT ? (
              can("component.create") ? (
                <ComponentForm
                  mode="create"
                  initialDraft={restoredComponentDraft}
                  onSuccess={(saved) => void afterComponentMutation(saved)}
                  onCancel={() => go({ action: null, field: null })}
                  onUnauthorized={handleComponentUnauthorized}
                  requiredPermission="component.create"
                />
              ) : (
                <ErrorState error={new Error("Not permitted: component.create is required.")} />
              )
            ) : !selected ? (
              <p style={{ color: "#555" }}>Select a type or component to inspect its schema.</p>
            ) : detailLoading ? (
              <LoadingState label="Loading schema…" />
            ) : detailError ? (
              <ErrorState error={detailError} onRetry={() => setDetailNonce((n) => n + 1)} />
            ) : detail ? (
              action === "edit-type" ? (
                can("content-type.update") ? (
                  <TypeForm
                    mode="edit"
                    initial={detail}
                    initialDraft={restoredDraft}
                    onSuccess={(saved) => void afterMutation(saved)}
                    onCancel={() => go({ action: null })}
                    onUnauthorized={handleUnauthorized}
                    requiredPermission="content-type.update"
                  />
                ) : (
                  <ErrorState error={new Error("Not permitted: content-type.update is required.")} />
                )
              ) : action === "delete-type" ? (
                can("content-type.delete") ? (
                  deleteForbidden ? (
                    <ErrorState
                      error={new Error("Not permitted: content-type.delete is required. The server enforces permissions.")}
                      onRetry={() => {
                        setDeleteForbidden(false);
                        go({ action: null });
                      }}
                    />
                  ) : (
                  <ConfirmDelete
                    target="type"
                    name={detail.displayName ?? detail.name}
                    refusal={deleteRefusal}
                    busy={deleting}
                    onConfirm={() => void handleDeleteType()}
                    onCancel={() => {
                      setDeleteRefusal(null);
                      go({ action: null });
                    }}
                  />
                  )
                ) : (
                  <ErrorState error={new Error("Not permitted: content-type.delete is required.")} />
                )
              ) : action === NEW_FIELD ? (
                can("content-type.update") ? (
                  <FieldForm
                    mode="create"
                    owner={{ kind: "content-type", id: detail.id }}
                    initialDraft={restoredFieldDraft}
                    onSuccess={() => void afterFieldMutation()}
                    onCancel={() => go({ action: null, field: null })}
                    onUnauthorized={handleFieldUnauthorized}
                    requiredPermission="content-type.update"
                  />
                ) : (
                  <ErrorState error={new Error("Not permitted: content-type.update is required.")} />
                )
              ) : action === EDIT_FIELD ? (
                (() => {
                  const target = fieldId
                    ? (detail.fields.find((f) => f.id === fieldId || f.name === fieldId) ?? null)
                    : null;
                  if (!target) {
                    return <ErrorState error={new Error(`Unknown field "${fieldId ?? ""}".`)} />;
                  }
                  return can("content-type.update") ? (
                    <FieldForm
                      mode="edit"
                      owner={{ kind: "content-type", id: detail.id }}
                      initial={target}
                      initialDraft={restoredFieldDraft}
                      onSuccess={() => void afterFieldMutation()}
                      onCancel={() => go({ action: null, field: null })}
                      onUnauthorized={handleFieldUnauthorized}
                      requiredPermission="content-type.update"
                      versionAtOpen={detail.activeSchemaVersion}
                    />
                  ) : (
                    <ErrorState error={new Error("Not permitted: content-type.update is required.")} />
                  );
                })()
              ) : action === DELETE_FIELD ? (
                (() => {
                  const target = fieldId
                    ? (detail.fields.find((f) => f.id === fieldId || f.name === fieldId) ?? null)
                    : null;
                  if (!target) {
                    return <ErrorState error={new Error(`Unknown field "${fieldId ?? ""}".`)} />;
                  }
                  return can("content-type.update") ? (
                    fieldForbidden ? (
                      <ErrorState
                        error={fieldForbiddenNotice()}
                        onRetry={() => {
                          setFieldForbidden(false);
                          go({ action: null, field: null });
                        }}
                      />
                    ) : (
                      <ConfirmDelete
                        target="field"
                        name={target.label ?? target.name}
                        refusal={fieldRefusal}
                        busy={fieldBusy}
                        onConfirm={() => void handleDeleteField(target)}
                        onCancel={() => {
                          setFieldRefusal(null);
                          go({ action: null, field: null });
                        }}
                      />
                    )
                  ) : (
                    <ErrorState error={new Error("Not permitted: content-type.update is required.")} />
                  );
                })()
              ) : (
                <TypeDetail
                  entry={{ kind: detail.kind, type: detail }}
                  onEdit={can("content-type.update") ? () => go({ action: "edit-type" }) : null}
                  onDelete={can("content-type.delete") ? () => go({ action: "delete-type" }) : null}
                  onAddField={
                    can("content-type.update") ? () => go({ action: NEW_FIELD, field: null }) : null
                  }
                  fieldActions={
                    can("content-type.update")
                      ? {
                          onEdit: (f) => go({ action: EDIT_FIELD, field: f.id }),
                          onDelete: (f) => go({ action: DELETE_FIELD, field: f.id }),
                          onMoveUp: fieldBusy ? undefined : (f) => void handleMoveField(f, -1),
                          onMoveDown: fieldBusy ? undefined : (f) => void handleMoveField(f, 1),
                        }
                      : null
                  }
                  fieldActionError={fieldActionError}
                />
              )
            ) : selectedComponent ? (
              componentDetailLoading && !componentDetail ? (
                <LoadingState label="Loading schema…" />
              ) : componentDetailError && !componentDetail ? (
                <ErrorState error={componentDetailError} onRetry={() => setComponentDetailNonce((n) => n + 1)} />
              ) : action === EDIT_COMPONENT ? (
                can("component.update") ? (
                  <ComponentForm
                    mode="edit"
                    initial={selectedComponent}
                    initialDraft={restoredComponentDraft}
                    onSuccess={(saved) => void afterComponentMutation(saved)}
                    onCancel={() => go({ action: null, field: null })}
                    onUnauthorized={handleComponentUnauthorized}
                    requiredPermission="component.update"
                  />
                ) : (
                  <ErrorState error={new Error("Not permitted: component.update is required.")} />
                )
              ) : action === DELETE_COMPONENT ? (
                can("component.delete") ? (
                  componentForbidden ? (
                    <ErrorState
                      error={componentForbiddenNotice("component.delete")}
                      onRetry={() => {
                        setComponentForbidden(false);
                        go({ action: null, field: null });
                      }}
                    />
                  ) : (
                    <ConfirmDelete
                      target="component"
                      name={selectedComponent.displayName ?? selectedComponent.name}
                      refusal={componentRefusal}
                      busy={componentDeleting}
                      onConfirm={() => void handleDeleteComponent()}
                      onCancel={() => {
                        setComponentRefusal(null);
                        go({ action: null, field: null });
                      }}
                    />
                  )
                ) : (
                  <ErrorState error={new Error("Not permitted: component.delete is required.")} />
                )
              ) : action === NEW_FIELD ? (
                can("component.update") ? (
                  <FieldForm
                    mode="create"
                    owner={{ kind: "component", id: selectedComponent.id }}
                    initialDraft={restoredFieldDraft}
                    onSuccess={() => void afterComponentFieldMutation()}
                    onCancel={() => go({ action: null, field: null })}
                    onUnauthorized={handleFieldUnauthorized}
                    requiredPermission="component.update"
                  />
                ) : (
                  <ErrorState error={new Error("Not permitted: component.update is required.")} />
                )
              ) : action === EDIT_FIELD ? (
                (() => {
                  const target = fieldId
                    ? ((selectedComponent.fields ?? []).find((f) => f.id === fieldId || f.name === fieldId) ?? null)
                    : null;
                  if (!target) {
                    return <ErrorState error={new Error(`Unknown field "${fieldId ?? ""}".`)} />;
                  }
                  return can("component.update") ? (
                    <FieldForm
                      mode="edit"
                      owner={{ kind: "component", id: selectedComponent.id }}
                      initial={target}
                      initialDraft={restoredFieldDraft}
                      onSuccess={() => void afterComponentFieldMutation()}
                      onCancel={() => go({ action: null, field: null })}
                      onUnauthorized={handleFieldUnauthorized}
                      requiredPermission="component.update"
                      versionAtOpen={selectedComponent.activeSchemaVersion}
                    />
                  ) : (
                    <ErrorState error={new Error("Not permitted: component.update is required.")} />
                  );
                })()
              ) : action === DELETE_FIELD ? (
                (() => {
                  const target = fieldId
                    ? ((selectedComponent.fields ?? []).find((f) => f.id === fieldId || f.name === fieldId) ?? null)
                    : null;
                  if (!target) {
                    return <ErrorState error={new Error(`Unknown field "${fieldId ?? ""}".`)} />;
                  }
                  return can("component.update") ? (
                    fieldForbidden ? (
                      <ErrorState
                        error={componentForbiddenNotice("component.update")}
                        onRetry={() => {
                          setFieldForbidden(false);
                          go({ action: null, field: null });
                        }}
                      />
                    ) : (
                      <ConfirmDelete
                        target="field"
                        name={target.label ?? target.name}
                        refusal={fieldRefusal}
                        busy={fieldBusy}
                        onConfirm={() => void handleDeleteComponentField(target)}
                        onCancel={() => {
                          setFieldRefusal(null);
                          go({ action: null, field: null });
                        }}
                      />
                    )
                  ) : (
                    <ErrorState error={new Error("Not permitted: component.update is required.")} />
                  );
                })()
              ) : (
                <ComponentDetail
                  component={selectedComponent}
                  onEdit={can("component.update") ? () => go({ action: EDIT_COMPONENT, field: null }) : null}
                  onDelete={can("component.delete") ? () => go({ action: DELETE_COMPONENT, field: null }) : null}
                  onAddField={
                    can("component.update") ? () => go({ action: NEW_FIELD, field: null }) : null
                  }
                  fieldActions={
                    can("component.update")
                      ? {
                          onEdit: (f) => go({ action: EDIT_FIELD, field: f.id }),
                          onDelete: (f) => go({ action: DELETE_FIELD, field: f.id }),
                          onMoveUp: fieldBusy ? undefined : (f) => void handleMoveComponentField(f, -1),
                          onMoveDown: fieldBusy ? undefined : (f) => void handleMoveComponentField(f, 1),
                        }
                      : null
                  }
                  fieldActionError={fieldActionError}
                />
              )
            ) : (
              <ErrorState error={new Error(`Unknown registry entry "${selected}".`)} />
            )}
          </div>
        </div>
      )}
    </main>
  );
}

export default function ContentTypesPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <RouteGuard requiredPermission="content-type.read">
        <ContentTypesInner />
      </RouteGuard>
    </Suspense>
  );
}
