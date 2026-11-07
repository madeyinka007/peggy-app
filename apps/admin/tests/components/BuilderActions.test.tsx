import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { FieldTable } from "@/components/FieldTable";
import { ApiRequestError } from "@/lib/api-client";
import type { RegistryComponent, RegistryField, RegistryView } from "@/lib/types";

// Controllable router/auth state for the gating-matrix tests (T108).
// File-level vi.mock overrides the static next/navigation stub in
// tests/setup.ts so each test can drive search params + assert redirects.
const navState = vi.hoisted(() => ({
  replace: vi.fn(),
  params: new URLSearchParams(),
}));
const authState = vi.hoisted(() => ({
  permissions: [] as string[],
  stashDraft: vi.fn(),
  takeDraft: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: navState.replace, prefetch: vi.fn() }),
  usePathname: () => "/content-types/",
  useSearchParams: () => navState.params,
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    principal: {
      user: { id: "u1", email: "author@example.com", name: "A", isSuperAdmin: false, isActive: true },
      permissions: authState.permissions,
    },
    loading: false,
    drafts: {},
    signIn: vi.fn(),
    signOut: vi.fn(),
    can: (p: string) => authState.permissions.includes(p),
    stashDraft: authState.stashDraft,
    takeDraft: authState.takeDraft,
  }),
}));

const listContentTypes = vi.fn();
const listComponents = vi.fn();
const getContentType = vi.fn();
const getComponent = vi.fn();
const createContentType = vi.fn();
const updateContentType = vi.fn();
const deleteContentType = vi.fn();
const createComponent = vi.fn();
const updateComponent = vi.fn();
const deleteComponent = vi.fn();
const createContentTypeField = vi.fn();
const createComponentField = vi.fn();
const updateComponentField = vi.fn();
const deleteComponentField = vi.fn();

vi.mock("@/lib/api-client", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/api-client")>();
  return {
    ...orig,
    listContentTypes: (...args: unknown[]) => listContentTypes(...args),
    listComponents: (...args: unknown[]) => listComponents(...args),
    getContentType: (...args: unknown[]) => getContentType(...args),
    getComponent: (...args: unknown[]) => getComponent(...args),
    createContentType: (...args: unknown[]) => createContentType(...args),
    updateContentType: (...args: unknown[]) => updateContentType(...args),
    deleteContentType: (...args: unknown[]) => deleteContentType(...args),
    createComponent: (...args: unknown[]) => createComponent(...args),
    updateComponent: (...args: unknown[]) => updateComponent(...args),
    deleteComponent: (...args: unknown[]) => deleteComponent(...args),
    createContentTypeField: (...args: unknown[]) => createContentTypeField(...args),
    createComponentField: (...args: unknown[]) => createComponentField(...args),
    updateComponentField: (...args: unknown[]) => updateComponentField(...args),
    deleteComponentField: (...args: unknown[]) => deleteComponentField(...args),
  };
});

import ContentTypesPage from "@/app/content-types/page";

function view(overrides: Partial<RegistryView> = {}): RegistryView {
  return {
    id: "ct1",
    name: "post",
    kind: "collection",
    collectionSlug: "posts",
    displayName: "Posts",
    description: null,
    isLocalized: false,
    hasDraftPublish: true,
    activeSchemaVersion: 3,
    fields: [],
    ...overrides,
  };
}

describe("Builder gating matrix (T108/US4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.permissions = [];
    authState.takeDraft.mockReturnValue(undefined);
    navState.params = new URLSearchParams();
    listContentTypes.mockResolvedValue({ data: [view()] });
    listComponents.mockResolvedValue({ data: [] });
    getContentType.mockResolvedValue(view());
  });

  it("Author (read-only) renders zero mutation buttons but read views intact", async () => {
    authState.permissions = ["content-type.read"];
    navState.params = new URLSearchParams("type=ct1");
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByRole("heading", { name: /posts/i })).toBeTruthy());
    expect(screen.getByRole("heading", { name: /fields/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /new content type/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /edit type/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete type/i })).toBeNull();
  });

  it("update-only set: edit present, delete absent", async () => {
    authState.permissions = ["content-type.read", "content-type.update"];
    navState.params = new URLSearchParams("type=ct1");
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /edit type/i })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /delete type/i })).toBeNull();
  });

  it("403 from mocked client ⇒ inline not-permitted notice, no crash", async () => {
    authState.permissions = ["content-type.read", "content-type.create"];
    navState.params = new URLSearchParams("action=new-type");
    createContentType.mockRejectedValue(new ApiRequestError(403, "Forbidden"));
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "product" } });
    fireEvent.change(screen.getByLabelText("Collection slug"), { target: { value: "products" } });
    fireEvent.click(screen.getByRole("button", { name: /create type/i }));
    await waitFor(() => expect(createContentType).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /not permitted: content-type\.create is required/i,
    );
    // Draft preserved: the rejected values are still in the inputs.
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("product");
  });

  it("401 ⇒ stash draft + login redirect with returnTo", async () => {
    authState.permissions = ["content-type.read", "content-type.create"];
    navState.params = new URLSearchParams("action=new-type");
    createContentType.mockRejectedValue(new ApiRequestError(401, "Unauthorized"));
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "product" } });
    fireEvent.change(screen.getByLabelText("Collection slug"), { target: { value: "products" } });
    fireEvent.click(screen.getByRole("button", { name: /create type/i }));
    await waitFor(() => expect(createContentType).toHaveBeenCalledTimes(1));
    expect(authState.stashDraft).toHaveBeenCalledWith(
      "builder:type-draft:new-type",
      expect.objectContaining({ name: "product", collectionSlug: "products" }),
    );
    expect(navState.replace).toHaveBeenCalledWith(
      expect.stringMatching(/^\/login\?returnTo=/),
    );
  });
});

function field(overrides: Partial<RegistryField> = {}): RegistryField {
  return {
    id: "f1",
    name: "title",
    label: "Title",
    fieldType: "text",
    required: true,
    localized: false,
    uniqueScope: null,
    defaultValue: null,
    searchable: false,
    validation: {},
    relationConfig: null,
    componentConfig: null,
    dynamiczoneConfig: null,
    mediaConfig: null,
    sortOrder: 0,
    ...overrides,
  };
}

describe("ConfirmDelete (T102)", () => {
  it("renders irreversibility copy for types", () => {
    render(<ConfirmDelete target="type" name="Product" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole("alertdialog")).toHaveAccessibleName("Delete content type?");
    expect(screen.getByText(/permanently deletes the type definition/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /delete type/i })).toBeTruthy();
  });

  it("renders irreversibility copy for components", () => {
    render(<ConfirmDelete target="component" name="SEO" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByText(/permanently deletes the component definition/i)).toBeTruthy();
  });

  it("renders deprecation copy for fields", () => {
    render(<ConfirmDelete target="field" name="subtitle" onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByText(/deprecated, not dropped/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /remove field/i })).toBeTruthy();
  });

  it("calls onConfirm and onCancel", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmDelete target="field" name="subtitle" onConfirm={onConfirm} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /remove field/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("replaces buttons with the refusal message when set", () => {
    render(
      <ConfirmDelete
        target="component"
        name="SEO"
        refusal="Component is referenced by fields"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Component is referenced by fields");
    expect(screen.queryByRole("button", { name: /delete component/i })).toBeNull();
    expect(screen.getByRole("button", { name: /close/i })).toBeTruthy();
  });

  it("disables confirm while busy", () => {
    render(<ConfirmDelete target="type" name="P" busy onConfirm={() => {}} onCancel={() => {}} />);
    expect(
      (screen.getByRole("button", { name: /deleting/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("FieldTable actions (T103)", () => {
  const rows = [
    field({ id: "f1", name: "title", sortOrder: 0 }),
    field({ id: "f2", name: "subtitle", label: null, fieldType: "text", required: false, sortOrder: 1 }),
  ];

  it("renders no Actions column without callbacks (read view)", () => {
    const { container } = render(<FieldTable fields={rows} />);
    expect(container.querySelectorAll("th")).toHaveLength(6);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders action buttons and wires callbacks with the row field", () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onMoveUp = vi.fn();
    const onMoveDown = vi.fn();
    render(
      <FieldTable
        fields={rows}
        actions={{ onEdit, onDelete, onMoveUp, onMoveDown }}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]!);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }));
    fireEvent.click(screen.getByRole("button", { name: "Move title down" }));
    expect(onMoveDown).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }));
  });

  it("disables move-up on the first row and move-down on the last", () => {
    render(
      <FieldTable
        fields={rows}
        actions={{ onMoveUp: () => {}, onMoveDown: () => {} }}
      />,
    );
    expect(
      (screen.getByRole("button", { name: "Move title up" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Move subtitle down" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Move subtitle up" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("shows each action subset independently", () => {
    render(<FieldTable fields={rows} actions={{ onEdit: () => {} }} />);
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: /move/i })).toBeNull();
  });
});

function component(overrides: Partial<RegistryComponent> = {}): RegistryComponent {
  // Faithful to GET /components: list rows carry no `fields` key (only
  // GET /components/:id adds it). The page fetches the detail on demand.
  return {
    id: "c1",
    name: "seo",
    displayName: "SEO",
    category: null,
    activeSchemaVersion: 1,
    ...overrides,
  };
}

describe("Component builder flows (T114/US3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.permissions = ["content-type.read", "component.create", "component.update", "component.delete"];
    authState.takeDraft.mockReturnValue(undefined);
    navState.params = new URLSearchParams();
    listContentTypes.mockResolvedValue({ data: [] });
    listComponents.mockResolvedValue({ data: [component()] });
    getComponent.mockResolvedValue(component());
  });

  it("create flow calls createComponent and lands on the component", async () => {
    navState.params = new URLSearchParams("action=new-component");
    createComponent.mockResolvedValue(component({ id: "c9", name: "cta" }));
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "cta" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "marketing" } });
    fireEvent.click(screen.getByRole("button", { name: /create component/i }));
    await waitFor(() => expect(createComponent).toHaveBeenCalledTimes(1));
    expect(createComponent).toHaveBeenCalledWith(
      expect.objectContaining({ name: "cta", category: "marketing" }),
    );
    expect(navState.replace).toHaveBeenCalledWith("/content-types/?type=c9");
  });

  it("edit flow loads the component and saves displayName via updateComponent", async () => {
    navState.params = new URLSearchParams("type=c1&action=edit-component");
    updateComponent.mockResolvedValue(component({ displayName: "Search SEO" }));
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByLabelText("Display name")).toBeTruthy());
    // Name is creation-only: disabled in edit mode.
    expect((screen.getByLabelText("Name") as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Search SEO" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateComponent).toHaveBeenCalledTimes(1));
    expect(updateComponent).toHaveBeenCalledWith("c1", expect.objectContaining({ displayName: "Search SEO" }));
  });

  it("referenced-delete refusal renders with the reference named, component stays", async () => {
    navState.params = new URLSearchParams("type=c1&action=delete-component");
    deleteComponent.mockRejectedValue(
      new ApiRequestError(409, "Error: Component is referenced by fields"),
    );
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByRole("alertdialog")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /delete component/i }));
    await waitFor(() => expect(deleteComponent).toHaveBeenCalledWith("c1"));
    expect(screen.getByRole("alert")).toHaveTextContent(/referenced by fields/i);
    // Refusal replaces the confirm buttons; the cancel path becomes Close.
    expect(screen.queryByRole("button", { name: /delete component/i })).toBeNull();
    expect(screen.getByRole("button", { name: /close/i })).toBeTruthy();
  });

  it("component field create calls the component-scoped client fn", async () => {
    navState.params = new URLSearchParams("type=c1&action=new-field");
    createComponentField.mockResolvedValue(field({ id: "f9", name: "metaTitle" }));
    getComponent.mockResolvedValue(component({ fields: [field({ id: "f9", name: "metaTitle" })] }));
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "metaTitle" } });
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() => expect(createComponentField).toHaveBeenCalledTimes(1));
    expect(createComponentField).toHaveBeenCalledWith("c1", expect.objectContaining({ name: "metaTitle" }));
    expect(createContentTypeField).not.toHaveBeenCalled();
  });

  it("component field reorder + remove call the component-scoped fns", async () => {
    const rows = [
      field({ id: "f1", name: "metaTitle", sortOrder: 0 }),
      field({ id: "f2", name: "metaDesc", label: null, sortOrder: 1 }),
    ];
    // Server list rows carry no fields; the detail fetch supplies them.
    listComponents.mockResolvedValue({ data: [component()] });
    getComponent.mockResolvedValue(component({ fields: rows, activeSchemaVersion: 2 }));
    navState.params = new URLSearchParams("type=c1");
    const { unmount } = render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Move metaTitle down" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Move metaTitle down" }));
    await waitFor(() => expect(updateComponentField).toHaveBeenCalledTimes(2));
    expect(updateComponentField).toHaveBeenCalledWith("c1", "f1", { sortOrder: 1 });
    expect(updateComponentField).toHaveBeenCalledWith("c1", "f2", { sortOrder: 0 });
    unmount();

    navState.params = new URLSearchParams("type=c1&action=delete-field&field=f1");
    render(<ContentTypesPage />);
    await waitFor(() => expect(screen.getByRole("alertdialog")).toBeTruthy());
    deleteComponentField.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: /remove field/i }));
    await waitFor(() => expect(deleteComponentField).toHaveBeenCalledTimes(1));
    expect(deleteComponentField).toHaveBeenCalledWith("c1", "f1");
  });
});
