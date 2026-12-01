import { describe, expect, it } from "vitest";
import { createIdGenerator, generateCallId } from "../../src/utils/id";

describe("createIdGenerator", () => {
  it("generates ids of the requested size from the alphabet", () => {
    const generate = createIdGenerator({ size: 8, alphabet: "ab" });
    const id = generate();
    expect(id).toHaveLength(8);
    expect(id).toMatch(/^[ab]+$/);
  });

  it("prefixes ids when a prefix is provided", () => {
    const generate = createIdGenerator({ prefix: "call", size: 4, alphabet: "01", separator: "-" });
    expect(generate()).toMatch(/^call-[01]{4}$/);
  });

  it("rejects alphabets that are too short", () => {
    expect(() => createIdGenerator({ alphabet: "a" })).toThrow(TypeError);
  });

  it("rejects a separator that appears in the alphabet", () => {
    expect(() => createIdGenerator({ prefix: "x", alphabet: "ab-", separator: "-" })).toThrow(
      /must not be part of the alphabet/,
    );
  });
});

describe("generateCallId", () => {
  it("produces call-prefixed lowercase alphanumeric ids", () => {
    expect(generateCallId()).toMatch(/^call-[0-9a-z]{16}$/);
  });
});
