/** T924 (US1): operator table, type capabilities and value coercion. */
import { describe, it, expect } from "vitest";
import {
  OPERATORS, OPERATOR_SPECS, asList, coerceOperand, coerceScalar, fieldCapabilities, isOperator, isUuid,
  operatorAllowed, parseFlag,
} from "../../src/content-query/index.js";
import type { ValueKind } from "../../src/content-query/index.js";

describe("fieldCapabilities", () => {
  it.each([
    ["text", "text", true, true, true], ["email", "text", true, true, true], ["uid", "text", true, true, true],
    ["enumeration", "text", true, true, true], ["url", "text", true, true, true],
    ["richtext", "text", true, false, true], ["markdown", "text", true, false, true],
    ["number", "number", true, true, true], ["integer", "number", true, true, true], ["decimal", "number", true, true, true],
    ["boolean", "boolean", true, true, true], ["date", "datetime", true, true, true], ["datetime", "datetime", true, true, true],
    ["time", "time", true, true, true],
  ])("%s → %s", (type, kind, filterable, sortable, selectable) => {
    expect(fieldCapabilities(type)).toEqual({ valueKind: kind, filterable, sortable, selectable });
  });

  it.each(["relation", "media", "component", "dynamiczone"])("%s is opaque", (type) => {
    expect(fieldCapabilities(type)).toEqual({ valueKind: null, filterable: false, sortable: false, selectable: false });
  });

  it("json is selectable but not queryable; unknown types likewise", () => {
    expect(fieldCapabilities("json")).toEqual({ valueKind: null, filterable: false, sortable: false, selectable: true });
    expect(fieldCapabilities("futuretype")).toEqual({ valueKind: null, filterable: false, sortable: false, selectable: true });
  });
});

describe("operator table", () => {
  it("covers all 21 Strapi operators", () => {
    expect(OPERATORS).toHaveLength(21);
    for (const op of OPERATORS) expect(OPERATOR_SPECS[op]).toBeDefined();
    expect(isOperator("$containz")).toBe(false);
    expect(isOperator("$eq")).toBe(true);
  });

  const allowed: Record<ValueKind, string[]> = {
    text: [...OPERATORS],
    number: ["$eq", "$ne", "$lt", "$lte", "$gt", "$gte", "$between", "$in", "$notIn", "$null", "$notNull"],
    datetime: ["$eq", "$ne", "$lt", "$lte", "$gt", "$gte", "$between", "$in", "$notIn", "$null", "$notNull"],
    time: ["$eq", "$ne", "$lt", "$lte", "$gt", "$gte", "$between", "$in", "$notIn", "$null", "$notNull"],
    boolean: ["$eq", "$ne", "$in", "$notIn", "$null", "$notNull"],
    uuid: ["$eq", "$ne", "$in", "$notIn", "$null", "$notNull"],
  };
  for (const [kind, ops] of Object.entries(allowed) as [ValueKind, string[]][]) {
    it(`allows exactly ${ops.length} operators on ${kind}`, () => {
      for (const op of OPERATORS) expect(operatorAllowed(op, kind)).toBe(ops.includes(op));
    });
  }
});

describe("coerceScalar", () => {
  it("numbers", () => {
    expect(coerceScalar("10", "number")).toEqual({ value: 10 });
    expect(coerceScalar("-2.5", "number")).toEqual({ value: -2.5 });
    expect(coerceScalar("1e3", "number")).toEqual({ value: 1000 });
    expect(coerceScalar(7, "number")).toEqual({ value: 7 });
    for (const bad of ["abc", "", " ", "1,2", "0x10", "Infinity", "NaN"]) expect(coerceScalar(bad, "number")).toHaveProperty("error");
  });
  it("booleans", () => {
    expect(coerceScalar("true", "boolean")).toEqual({ value: true });
    expect(coerceScalar("0", "boolean")).toEqual({ value: false });
    expect(coerceScalar(true, "boolean")).toEqual({ value: true });
    expect(coerceScalar("yes", "boolean")).toHaveProperty("error");
  });
  it("datetimes", () => {
    expect(coerceScalar("2026-01-01", "datetime")).toEqual({ value: "2026-01-01" });
    expect(coerceScalar("2026-01-01T10:00:00Z", "datetime")).toEqual({ value: "2026-01-01T10:00:00Z" });
    expect(coerceScalar("2026-01-01 10:00:00+01:00", "datetime")).toEqual({ value: "2026-01-01 10:00:00+01:00" });
    for (const bad of ["not-a-date", "2026-13-45", "01/02/2026"]) expect(coerceScalar(bad, "datetime")).toHaveProperty("error");
  });
  it("times", () => {
    expect(coerceScalar("09:30", "time")).toEqual({ value: "09:30" });
    expect(coerceScalar("23:59:59.5", "time")).toEqual({ value: "23:59:59.5" });
    expect(coerceScalar("25:00", "time")).toHaveProperty("error");
  });
  it("uuids and text", () => {
    expect(coerceScalar("1BA4B42A-E2CF-4C17-969D-D46A8E8C4B90", "uuid")).toEqual({ value: "1ba4b42a-e2cf-4c17-969d-d46a8e8c4b90" });
    expect(coerceScalar("nope", "uuid")).toHaveProperty("error");
    expect(coerceScalar("anything %_", "text")).toEqual({ value: "anything %_" });
    expect(coerceScalar({}, "text")).toHaveProperty("error");
    expect(coerceScalar("x".repeat(100), "number")).toHaveProperty("error");
  });
});

describe("coerceOperand", () => {
  it("scalar operators reject lists and objects", () => {
    expect(coerceOperand("$eq", ["a"], "text", 100)).toHaveProperty("error");
    expect(coerceOperand("$gt", { a: 1 }, "number", 100)).toHaveProperty("error");
  });
  it("list operators", () => {
    expect(coerceOperand("$in", ["1", "2"], "number", 100)).toEqual({ value: [1, 2] });
    expect(coerceOperand("$in", { "0": "a", "150": "b" }, "text", 200)).toEqual({ value: ["a", "b"] });
    expect(coerceOperand("$in", "a", "text", 100)).toHaveProperty("error");
    expect(coerceOperand("$in", ["1", "x"], "number", 100)).toHaveProperty("error");
    expect(coerceOperand("$notIn", Array.from({ length: 101 }, String), "text", 100)).toHaveProperty("error");
  });
  it("$between needs exactly two values", () => {
    expect(coerceOperand("$between", ["1", "5"], "number", 100)).toEqual({ value: [1, 5] });
    expect(coerceOperand("$between", ["1"], "number", 100)).toHaveProperty("error");
    expect(coerceOperand("$between", "1", "number", 100)).toHaveProperty("error");
  });
  it("flags", () => {
    expect(coerceOperand("$null", "true", "text", 100)).toEqual({ value: true });
    expect(coerceOperand("$notNull", "false", "number", 100)).toEqual({ value: false });
    expect(coerceOperand("$null", "maybe", "text", 100)).toHaveProperty("error");
  });
});

describe("helpers", () => {
  it("parseFlag / asList / isUuid", () => {
    expect(parseFlag("TRUE")).toBe(true);
    expect(parseFlag(false)).toBe(false);
    expect(parseFlag(1)).toBeUndefined();
    expect(asList({ a: 1 })).toBeNull();
    expect(asList({})).toBeNull();
    expect(asList("x")).toBeNull();
    expect(isUuid("1ba4b42a-e2cf-4c17-969d-d46a8e8c4b90")).toBe(true);
  });
});
