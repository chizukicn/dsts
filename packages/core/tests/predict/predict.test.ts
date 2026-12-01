import { describe, expect, expectTypeOf, it } from "vitest";
import { ChatAdapter } from "../../src/adapters/chat-adapter";
import { Predict } from "../../src/predict/predict";
import { createMockLM } from "../helpers/mock-lm";

describe("predict", () => {
  it("requires an lm in context", async () => {
    const predict = new Predict("question -> answer");
    await expect(predict({ question: "hi" })).rejects.toThrow(/No LM in context/);
  });

  it("runs a json completion through the default adapter", async () => {
    const lm = createMockLM([{ text: JSON.stringify({ answer: "Paris" }) }]);
    const predict = new Predict("question -> answer");

    const prediction = await predict({ question: "Capital of France?" }, { lm });
    expectTypeOf(predict.forward).parameter(0).toEqualTypeOf<{ question: string }>();
    expectTypeOf(prediction.values).toEqualTypeOf<Readonly<{ answer: string }>>();

    expect(prediction.values).toEqual({ answer: "Paris" });
    expect(lm.requests).toHaveLength(1);
    expect(lm.requests[0]?.tools).toBeUndefined();
    expect(lm.requests[0]?.messages.some((message) => message.role === "system")).toBe(true);
    expect(lm.requests[0]?.messages.at(-1)?.content).toContain("Capital of France?");
  });

  it("parses chat-adapter completions", async () => {
    const lm = createMockLM([{
      text: "[[ ## answer ## ]]\n42\n\n[[ ## completed ## ]]"
    }]);
    const predict = new Predict("question -> answer");

    await expect(predict(
      { question: "6*7?" },
      { lm, adapter: new ChatAdapter() },
    )).resolves.toMatchObject({ values: { answer: "42" } });
  });

  it("rejects invalid model outputs", async () => {
    const lm = createMockLM([{ text: JSON.stringify({ answer: 7 }) }]);
    const predict = new Predict("question -> answer");
    await expect(predict({ question: "q" }, { lm })).rejects.toThrow(/Invalid signature output/);
  });

  it("assigns predictId, generating one when omitted", () => {
    const plain = new Predict("question -> answer");
    expect(plain.predictId).toMatch(/^predict-[0-9a-z]{16}$/);

    const tagged = new Predict("question -> answer", { predictId: "step1" });
    expect(tagged.predictId).toBe("step1");
  });

  it("writes predictId into the adapter context", async () => {
    let seen: string | undefined;
    const lm = createMockLM([{ text: JSON.stringify({ answer: "Paris" }) }]);
    const predict = new Predict("question -> answer", { predictId: "qa" });

    await predict(
      { question: "Capital of France?" },
      {
        lm,
        adapter: {
          async call(_lm, _signature, _demos, _inputs, options) {
            seen = options?.predictId;
            return { answer: "Paris" };
          }
        }
      },
    );

    expect(seen).toBe("qa");
  });
});
