import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TypeForm } from "@/components/TypeForm";
import { ApiRequestError } from "@/lib/api-client";
import type { RegistryView } from "@/lib/types";

const createContentType = vi.fn();
const updateContentType = vi.fn();

vi.mock("@/lib/api-client", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/api-client")>();
  return {
    ...orig,
    createContentType: (...args: unknown[]) => createContentType(...args),
    updateContentType: (...args: unknown[]) => updateContentType(...args),
  };
});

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

beforeEach(() => {
  vi.clearAllMocks();
});

describe("TypeForm (T104/T106)", () => {
  it("create mode renders name, kind, slug; edit mode hides kind (FR-108)", () => {
    const { rerender } = render(<TypeForm mode="create" onSuccess={() => {}} onCancel={() => {}} />);
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Kind")).toBeTruthy();
    expect(screen.getByLabelText("Collection slug")).toBeTruthy();
    rerender(<TypeForm mode="edit" initial={view()} onSuccess={() => {}} onCancel={() => {}} />);
    expect(screen.queryByLabelText("Kind")).toBeNull();
    expect(screen.getByText(/immutable after creation/i)).toBeTruthy();
  });

  it("create submits trimmed values and returns the saved row", async () => {
    const onSuccess = vi.fn();
    createContentType.mockResolvedValue(view());
    render(<TypeForm mode="create" onSuccess={onSuccess} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "  product " } });
    fireEvent.change(screen.getByLabelText("Collection slug"), { target: { value: "products" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "single" } });
    fireEvent.click(screen.getByRole("button", { name: /create type/i }));
    await waitFor(() => expect(createContentType).toHaveBeenCalledTimes(1));
    expect(createContentType).toHaveBeenCalledWith(
      expect.objectContaining({ name: "product", kind: "single", collectionSlug: "products" }),
    );
    expect(onSuccess).toHaveBeenCalledWith(expect.objectContaining({ id: "ct1" }));
  });

  it("edit submits and preserves payload on 400 with inline field error", async () => {
    const onSuccess = vi.fn();
    updateContentType.mockRejectedValue(new ApiRequestError(400, 'duplicate key value violates unique constraint "content_types_name_key"'));
    render(<TypeForm mode="edit" initial={view()} onSuccess={onSuccess} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "taken" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateContentType).toHaveBeenCalledTimes(1));
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/duplicate key/i);
    // Payload preserved: the rejected value is still in the input.
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("taken");
  });

  it("unmatched errors render as a banner", async () => {
    createContentType.mockRejectedValue(new ApiRequestError(500, "boom"));
    render(<TypeForm mode="create" onSuccess={() => {}} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText("Collection slug"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /create type/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("boom"));
  });

  it("cancel calls onCancel", () => {
    const onCancel = vi.fn();
    render(<TypeForm mode="create" onSuccess={() => {}} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
