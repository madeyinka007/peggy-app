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
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { ErrorState, EmptyState, LoadingState } from "@/components/ErrorState";
import { FieldTable } from "@/components/FieldTable";
import { RouteGuard } from "@/components/RouteGuard";
import { TypeForm } from "@/components/TypeForm";
import { ApiRequestError, deleteContentType, getContentType, listComponents, listContentTypes } from "@/lib/api-client";
import { useAuth } from "@/lib/auth";
import { isUnauthorized, type RegistryComponent, type RegistryView, type TypeDraft } from "@/lib/types";

function TypeDetail({
  entry,
  onEdit,
  onDelete,
}: {
  entry: { kind: string; type: RegistryView };
  onEdit: (() => void) | null;
  onDelete: (() => void) | null;
}) {
  const { type } = entry;
  return (
    <section aria-label="Type detail" style={{ marginTop: "1rem" }}>
      <h2>
        {type.displayName ?? type.name}{" "}
        <span style={{ fontWeight: 400, fontSize: "0.9rem", color: "#555" }}>({type.kind})</span>
      </h2>
      {onEdit || onDelete ? (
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
      <FieldTable fields={type.fields} />
    </section>
  );
}

function ComponentDetail({ component }: { component: RegistryComponent }) {
  return (
    <section aria-label="Component detail" style={{ marginTop: "1rem" }}>
      <h2>
        {component.displayName ?? component.name}{" "}
        <span style={{ fontWeight: 400, fontSize: "0.9rem", color: "#555" }}>(component)</span>
      </h2>
      {component.category ? <p style={{ color: "#555" }}>Category: {component.category}</p> : null}
      <h3>Fields ({component.fields?.length ?? 0})</h3>
      <FieldTable fields={component.fields ?? []} />
    </section>
  );
}

function stashKeyFor(action: string | null): string {
  return `builder:type-draft:${action ?? "none"}`;
}

function ContentTypesInner() {
  const params = useSearchParams();
  const router = useRouter();
  const selected = params.get("type");
  const action = params.get("action");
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

  // One-shot resume of a builder draft stashed on 401 (R-07 pattern).
  // Keyed by action so a create-draft never seeds an edit form or vice versa.
  useEffect(() => {
    const stashed = takeDraft(stashKeyFor(action)) as TypeDraft | undefined;
    if (stashed) setRestoredDraft(stashed);
    else setRestoredDraft(undefined);
    // takeDraft is a one-shot resume; action re-runs on navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  function go(next: { type?: string | null; action?: string | null }): void {
    const q = new URLSearchParams();
    const t = next.type === undefined ? selected : next.type;
    const a = next.action === undefined ? action : next.action;
    if (t) q.set("type", t);
    if (a) q.set("action", a);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, types, detailNonce]);

  const selectedComponent = !detail && selected
    ? (components.find((c) => c.id === selected || c.name === selected) ?? null)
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
              ) : (
                <TypeDetail
                  entry={{ kind: detail.kind, type: detail }}
                  onEdit={can("content-type.update") ? () => go({ action: "edit-type" }) : null}
                  onDelete={can("content-type.delete") ? () => go({ action: "delete-type" }) : null}
                />
              )
            ) : selectedComponent ? (
              <ComponentDetail component={selectedComponent} />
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
