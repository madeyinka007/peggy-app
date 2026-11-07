import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { FieldForm } from "@/components/FieldForm";
import { ApiRequestError } from "@/lib/api-client";
import type { FieldOwner, RegistryField } from "@/lib/types";

const createContentTypeField = vi.fn();
const createComponentField = vi.fn();
const updateField = vi.fn();
const updateComponentField = vi.fn();
const getContentType = vi.fn();
const getComponent = vi.fn();

vi.mock("@/lib/api-client", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/api-client")>();
  return {
    ...orig,
    createContentTypeField: (...args: unknown[]) => createContentTypeField(...args),
    createComponentField: (...args: unknown[]) => createComponentField(...args),
    updateField: (...args: unknown[]) => updateField(...args),
    updateComponentField: (...args: unknown[]) => updateComponentField(...args),
    getContentType: (...args: unknown[]) => getContentType(...args),
    getComponent: (...args: unknown[]) => getComponent(...args),
  };
});

const typeOwner: FieldOwner = { kind: "content-type", id: "ct1" };
const componentOwner: FieldOwner = { kind: "component", id: "c1" };

function field(overrides: Partial<RegistryField> = {}): RegistryField {
  return {
    id: "f1",
    name: "subtitle",
    label: "Subtitle",
    fieldType: "text",
    required: false,
    localized: true,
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

beforeEach(() => {
  vi.clearAllMocks();
  getContentType.mockResolvedValue({ id: "ct1", activeSchemaVersion: 3 });
  getComponent.mockResolvedValue({ id: "c1", activeSchemaVersion: 1 });
});

function fillName(value: string): void {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value } });
}

describe("FieldForm (T109/T111)", () => {
  it("create mode renders all config textareas, enum preset hint, and sortOrder display (FR-106)", () => {
    render(<FieldForm mode="create" owner={typeOwner} onSuccess={() => {}} onCancel={() => {}} />);
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Label")).toBeTruthy();
    expect(screen.getByLabelText("Field type")).toBeTruthy();
    expect(screen.getByLabelText("Unique scope")).toBeTruthy();
    expect(screen.getByLabelText("Default value (JSON)")).toBeTruthy();
    for (const label of [
      "Validation (JSON)",
      "Relation config (JSON)",
      "Component config (JSON)",
      "Dynamic zone config (JSON)",
      "Media config (JSON)",
    ]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByText(/enumeration preset/i)).toBeTruthy();
    expect(screen.getByText(/sort order/i)).toBeTruthy();
  });

  it("invalid JSON is blocked client-side, nothing sent", async () => {
    const onSuccess = vi.fn();
    render(<FieldForm mode="create" owner={typeOwner} onSuccess={onSuccess} onCancel={() => {}} />);
    fillName("status");
    fireEvent.change(screen.getByLabelText("Validation (JSON)"), { target: { value: "{bad json" } });
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/invalid json/i));
    expect(createContentTypeField).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("422 reserved-name maps inline on the name input, payload preserved", async () => {
    const onSuccess = vi.fn();
    createContentTypeField.mockRejectedValue(new ApiRequestError(422, "Error: Reserved field name: id"));
    render(<FieldForm mode="create" owner={typeOwner} onSuccess={onSuccess} onCancel={() => {}} />);
    fillName("id");
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() => expect(createContentTypeField).toHaveBeenCalledTimes(1));
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/reserved field name/i);
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("id");
  });

  it("fieldType change requires explicit confirm warning about existing data (R-07-02)", async () => {
    const onSuccess = vi.fn();
    updateField.mockResolvedValue(field({ fieldType: "number" }));
    render(
      <FieldForm
        mode="edit"
        owner={typeOwner}
        initial={field()}
        versionAtOpen={3}
        onSuccess={onSuccess}
        onCancel={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Field type"), { target: { value: "number" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    // Warns first, does not save.
    await waitFor(() => expect(screen.getByRole("button", { name: /confirm type change/i })).toBeTruthy());
    expect(screen.getByRole("alert")).toHaveTextContent(/no migration/i);
    expect(updateField).not.toHaveBeenCalled();
    // Confirm, then the save goes through naming the new type.
    fireEvent.click(screen.getByRole("button", { name: /confirm type change/i }));
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateField).toHaveBeenCalledTimes(1));
    expect(updateField).toHaveBeenCalledWith("ct1", "f1", expect.objectContaining({ fieldType: "number" }));
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ fieldType: "number" }));
  });

  it("reserved-name rename is blocked client-side (R-07-02)", async () => {
    updateField.mockResolvedValue(field());
    render(
      <FieldForm
        mode="edit"
        owner={typeOwner}
        initial={field()}
        versionAtOpen={3}
        onSuccess={() => {}}
        onCancel={() => {}}
      />,
    );
    fillName("createdAt");
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/reserved field name/i));
    expect(updateField).not.toHaveBeenCalled();
  });

  it("cleared configs and label send explicit nulls on edit (not omission)", async () => {
    updateField.mockResolvedValue(field({ relationConfig: null, label: null }));
    render(
      <FieldForm
        mode="edit"
        owner={typeOwner}
        initial={field({ relationConfig: { target: "post" } })}
        versionAtOpen={3}
        onSuccess={() => {}}
        onCancel={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Relation config (JSON)"), { target: { value: "  " } });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateField).toHaveBeenCalledTimes(1));
    expect(updateField).toHaveBeenCalledWith(
      "ct1",
      "f1",
      expect.objectContaining({ relationConfig: null, label: null }),
    );
  });

  it("mid-edit version change warns, keeps payload, and lets a reviewed save through", async () => {
    const onSuccess = vi.fn();
    getContentType.mockResolvedValue({ id: "ct1", activeSchemaVersion: 4 });
    updateField.mockResolvedValue(field({ label: "Sub" }));
    render(
      <FieldForm
        mode="edit"
        owner={typeOwner}
        initial={field()}
        versionAtOpen={3}
        onSuccess={onSuccess}
        onCancel={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Sub" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/schema changed.*v3 → v4/i),
    );
    expect(updateField).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Label") as HTMLInputElement).value).toBe("Sub");
    // Review done — saving again proceeds from the fresh baseline.
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateField).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ label: "Sub" }));
  });

  it("create submits trimmed values with parsed JSON and returns the saved row", async () => {
    const onSuccess = vi.fn();
    const saved = field({ id: "f9", name: "status", fieldType: "enumeration" });
    createContentTypeField.mockResolvedValue(saved);
    render(<FieldForm mode="create" owner={typeOwner} onSuccess={onSuccess} onCancel={() => {}} />);
    fillName("  status ");
    fireEvent.change(screen.getByLabelText("Field type"), { target: { value: "enumeration" } });
    fireEvent.change(screen.getByLabelText("Validation (JSON)"), {
      target: { value: '{"options": ["draft", "review"]}' },
    });
    fireEvent.change(screen.getByLabelText("Default value (JSON)"), { target: { value: '"draft"' } });
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() => expect(createContentTypeField).toHaveBeenCalledTimes(1));
    expect(createContentTypeField).toHaveBeenCalledWith(
      "ct1",
      expect.objectContaining({
        name: "status",
        fieldType: "enumeration",
        validation: { options: ["draft", "review"] },
        defaultValue: "draft",
      }),
    );
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: "f9" }));
  });

  it("component owner calls the component-scoped create fn", async () => {
    createComponentField.mockResolvedValue(field({ id: "f9" }));
    render(<FieldForm mode="create" owner={componentOwner} onSuccess={() => {}} onCancel={() => {}} />);
    fillName("metaTitle");
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() => expect(createComponentField).toHaveBeenCalledTimes(1));
    expect(createComponentField).toHaveBeenCalledWith(
      "c1",
      expect.objectContaining({ name: "metaTitle" }),
    );
    expect(createContentTypeField).not.toHaveBeenCalled();
  });

  it("403 surfaces the named not-permitted notice; 401 stashes via onUnauthorized", async () => {
    const onUnauthorized = vi.fn();
    createContentTypeField
      .mockRejectedValueOnce(new ApiRequestError(403, "Forbidden"))
      .mockRejectedValueOnce(new ApiRequestError(401, "Unauthorized"));
    const { rerender } = render(
      <FieldForm mode="create" owner={typeOwner} onSuccess={() => {}} onCancel={() => {}} requiredPermission="content-type.update" />,
    );
    fillName("subtitle");
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/not permitted: content-type\.update/i),
    );

    rerender(
      <FieldForm
        mode="create"
        owner={typeOwner}
        onSuccess={() => {}}
        onCancel={() => {}}
        onUnauthorized={onUnauthorized}
      />,
    );
    fillName("subtitle");
    fireEvent.click(screen.getByRole("button", { name: /create field/i }));
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    expect(onUnauthorized).toHaveBeenCalledWith(expect.objectContaining({ name: "subtitle" }));
  });

  it("cancel calls onCancel", () => {
    const onCancel = vi.fn();
    render(<FieldForm mode="create" owner={typeOwner} onSuccess={() => {}} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
