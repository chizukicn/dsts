import { describe, expect, it } from "vitest";
import { schema, SignatureValidationError } from "../../src/signatures/schema";

describe("schema scalars", () => {
  it("validates string, number, and boolean values", () => {
    expect(schema.string()["~standard"].validate("ok")).toEqual({ value: "ok" });
    expect(schema.string()["~standard"].validate(1)).toEqual({ issues: [{ message: "Expected string" }] });
    expect(schema.number()["~standard"].validate(3)).toEqual({ value: 3 });
    expect(schema.number()["~standard"].validate(Number.NaN)).toEqual({ issues: [{ message: "Expected number" }] });
    expect(schema.boolean()["~standard"].validate(false)).toEqual({ value: false });
  });

  it("embeds descriptions into json schema", () => {
    expect(schema.string("A name.")["~standard"].jsonSchema.input({ target: "draft-2020-12" })).toEqual({
      type: "string",
      description: "A name."
    });
  });
});

describe("schema.object", () => {
  const person = schema.object({
    name: schema.string(),
    age: schema.number().optional()
  });

  it("accepts required and optional fields", () => {
    expect(person["~standard"].validate({ name: "Ada" })).toEqual({ value: { name: "Ada" } });
    expect(person["~standard"].validate({ name: "Ada", age: 36 })).toEqual({
      value: { name: "Ada", age: 36 }
    });
  });

  it("reports missing, unexpected, and invalid fields", () => {
    expect(person["~standard"].validate({})).toEqual({
      issues: [{ path: ["name"], message: "Required field" }]
    });
    expect(person["~standard"].validate({ name: "Ada", extra: true })).toEqual({
      issues: [{ path: ["extra"], message: "Unexpected field" }]
    });
    expect(person["~standard"].validate({ name: 1 })).toEqual({
      issues: [{ path: ["name"], message: "Expected string" }]
    });
  });
});

describe("schema.array / tuple / record / union", () => {
  it("validates arrays with nested path issues", () => {
    const values = schema.array(schema.number());
    expect(values["~standard"].validate([1, 2])).toEqual({ value: [1, 2] });
    expect(values["~standard"].validate([1, "x"])).toEqual({
      issues: [{ path: [1], message: "Expected number" }]
    });
  });

  it("validates fixed-length tuples", () => {
    const pair = schema.tuple([schema.string(), schema.number()]);
    expect(pair["~standard"].validate(["a", 1])).toEqual({ value: ["a", 1] });
    expect(pair["~standard"].validate(["a"])).toEqual({
      issues: [{ message: "Expected a tuple of length 2" }]
    });
  });

  it("validates records and unions", () => {
    const bag = schema.record(schema.boolean());
    expect(bag["~standard"].validate({ on: true })).toEqual({ value: { on: true } });
    expect(bag["~standard"].validate([])).toEqual({ issues: [{ message: "Expected a record" }] });

    const either = schema.union([schema.string(), schema.number()]);
    expect(either["~standard"].validate("x")).toEqual({ value: "x" });
    expect(either["~standard"].validate(true)).toEqual({
      issues: [{ message: "Value did not match any union member" }]
    });
  });
});

describe("schema.literal / enum", () => {
  it("validates literals and enums", () => {
    expect(schema.literal("draft")["~standard"].validate("draft")).toEqual({ value: "draft" });
    expect(schema.literal("draft")["~standard"].validate("done")).toEqual({
      issues: [{ message: "Expected \"draft\"" }]
    });
    expect(schema.enum(["a", "b"])["~standard"].validate("b")).toEqual({ value: "b" });
    // @ts-expect-error empty literal lists are rejected at runtime
    expect(() => schema.literal([])).toThrow(/at least one literal/);
  });

  it("supports TypeScript numeric enums without reverse mappings", () => {
    enum Status {
      Draft = 0,
      Ready = 1
    }
    const status = schema.enum(Status);
    expect(status["~standard"].validate(Status.Ready)).toEqual({ value: 1 });
    expect(status["~standard"].jsonSchema.input({ target: "draft-2020-12" })).toEqual({
      enum: [0, 1]
    });
  });
});

describe("signatureValidationError", () => {
  it("formats side and issue messages", () => {
    const error = new SignatureValidationError("input", [{ message: "bad" }, { message: "worse" }]);
    expect(error).toBeInstanceOf(TypeError);
    expect(error.name).toBe("SignatureValidationError");
    expect(error.message).toBe("Invalid signature input: bad; worse");
  });
});
