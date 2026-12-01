import { describe, expect, expectTypeOf, it } from "vitest";
import { ChainOfThought } from "../../src/predict/chain-of-thought";
import { Reasoning } from "../../src/primitives/reasoning";
import { schema } from "../../src/signatures/schema";
import { Signature } from "../../src/signatures/signature";
import { createMockLM } from "../helpers/mock-lm";

describe("chain of thought", () => {
  it("fills simulated reasoning from the completion wire", async () => {
    const lm = createMockLM([{
      text: JSON.stringify({
        reasoning: "Add the numbers.",
        answer: "5"
      })
    }]);
    const cot = new ChainOfThought("question -> answer");

    const prediction = await cot({ question: "2+3?" }, { lm });

    expectTypeOf(prediction.values.reasoning).toEqualTypeOf<InstanceType<typeof Reasoning>>();
    expect(prediction.values.answer).toBe("5");
    expect(prediction.values.reasoning).toBeInstanceOf(Reasoning);
    expect(prediction.values.reasoning).toMatchObject({ content: "Add the numbers." });
    expect(prediction.values.reasoning).not.toHaveProperty("native");
    expect(lm.requests[0]?.messages.at(-1)?.content).toContain("reasoning");
  });

  it("fills native reasoning from the provider channel", async () => {
    const lm = createMockLM([{
      text: JSON.stringify({ answer: "5" }),
      reasoning: "Add the numbers on the native channel."
    }], { supports: ["reasoning"] });
    const cot = new ChainOfThought("question -> answer");

    const prediction = await cot({ question: "2+3?" }, { lm });

    expect(prediction.values.answer).toBe("5");
    expect(prediction.values.reasoning).toBeInstanceOf(Reasoning);
    expect(prediction.values.reasoning).toMatchObject({
      content: "Add the numbers on the native channel.",
      native: true
    });
    // Native reasoning leaves the wire, so the prompt should not ask for a reasoning field.
    expect(lm.requests[0]?.messages[0]?.content).not.toContain("`reasoning`");
    expect(lm.requests[0]?.messages.at(-1)?.content).toContain("`answer`");
  });

  it("supports a custom reasoning field name", async () => {
    const lm = createMockLM([{
      text: JSON.stringify({
        thought: "Think first.",
        answer: "ok"
      })
    }]);
    const signature = Signature.with({
      inputFields: schema.object({ question: schema.string() }),
      outputFields: schema.object({ answer: schema.string() })
    });
    const cot = new ChainOfThought(signature, { reasoningField: "thought" });

    const prediction = await cot({ question: "q" }, { lm });
    expectTypeOf(cot.forward).parameter(0).toEqualTypeOf<{ question: string }>();
    expectTypeOf(prediction.values.thought).toEqualTypeOf<InstanceType<typeof Reasoning>>();
    expectTypeOf(prediction.values.answer).toEqualTypeOf<string>();
    expect(prediction.values.thought).toBeInstanceOf(Reasoning);
    expect(prediction.values).toMatchObject({
      answer: "ok",
      thought: { content: "Think first." }
    });
  });

  it("forwards predictId to the inner Predict", () => {
    const cot = new ChainOfThought("question -> answer", { predictId: "cot" });
    expect(cot.predict.predictId).toBe("cot");
  });
});
