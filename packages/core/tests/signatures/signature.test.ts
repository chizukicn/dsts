import { describe, expect, it } from "vitest";
import { schema, SignatureValidationError } from "../../src/signatures/schema";
import { resolveSignature, Signature } from "../../src/signatures/signature";

describe("signature.with", () => {
  it("builds from a string shorthand", async () => {
    const signature = Signature.with("question -> answer");
    expect(signature.instructions).toContain("`question`");
    expect(signature.instructions).toContain("`answer`");
    await expect(signature.validateInputs({ question: "hi" })).resolves.toEqual({ question: "hi" });
    await expect(signature.validateOutputs({ answer: "there" })).resolves.toEqual({ answer: "there" });
  });

  it("builds from schema fields and rejects overlapping names", () => {
    const signature = Signature.with({
      instructions: "Answer the question.",
      inputFields: schema.object({ question: schema.string() }),
      outputFields: schema.object({ answer: schema.string() })
    });
    expect(signature.instructions).toBe("Answer the question.");

    expect(() => Signature.with({
      inputFields: { question: { type: "string" } },
      outputFields: { question: { type: "string" } }
    })).toThrow(/both an input and an output/);
  });

  it("supports with/addInputField/addOutputField chaining", async () => {
    const base = Signature.with("question -> answer");
    const next = base
      .with({ instructions: "Be brief." })
      .addInputField("context", schema.string())
      .addOutputField("confidence", schema.number());

    expect(next.instructions).toBe("Be brief.");
    await expect(next.validateInputs({ question: "q", context: "c" })).resolves.toEqual({
      question: "q",
      context: "c"
    });
    await expect(next.validateOutputs({ answer: "a", confidence: 0.9 })).resolves.toEqual({
      answer: "a",
      confidence: 0.9
    });
  });

  it("throws SignatureValidationError for invalid schema values", async () => {
    const signature = Signature.with("question -> answer");
    await expect(signature.validateInputs(
      // @ts-expect-error intentionally invalid runtime input
      { question: 1 },
    )).rejects.toBeInstanceOf(SignatureValidationError);
  });
});

describe("resolveSignature", () => {
  it("returns Signature instances unchanged and parses strings", () => {
    const signature = Signature.with("a -> b");
    expect(resolveSignature(signature)).toBe(signature);
    expect(resolveSignature("q -> a").instructions).toContain("`q`");
  });
});
