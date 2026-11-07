import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { FieldTable } from "@/components/FieldTable";
import type { RegistryField } from "@/lib/types";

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
