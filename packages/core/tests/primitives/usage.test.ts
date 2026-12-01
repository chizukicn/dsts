import { describe, expect, it } from "vitest";
import { lmUsage } from "../../src/clients/lm";
import { Predict } from "../../src/predict/predict";
import { ReAct } from "../../src/predict/react";
import { defineModule } from "../../src/primitives/module";
import { Prediction } from "../../src/primitives/prediction";
import { addUsage, createUsageTracker } from "../../src/primitives/usage";
import { schema } from "../../src/signatures/schema";
import { createMockLM } from "../helpers/mock-lm";

describe("usageTracker", () => {
  it("totals entries and rolls nested scopes into the parent", () => {
    const parent = createUsageTracker();
    parent.add(lmUsage({ inputTokens: 1, outputTokens: 1 })!);
    const child = parent.enter();
    child.tracker.add(lmUsage({ inputTokens: 2, outputTokens: 3 })!);
    child.tracker.add(lmUsage({ inputTokens: 4, outputTokens: 0 })!);
    expect(child.tracker.total()).toEqual({
      inputTokens: 6,
      outputTokens: 3,
      totalTokens: 9
    });
    child.leave();
    expect(parent.total()).toEqual({
      inputTokens: 7,
      outputTokens: 4,
      totalTokens: 11
    });
  });

  it("keeps per-call entries with model metadata for peak stats", async () => {
    const usageA = lmUsage({ inputTokens: 1, outputTokens: 2, totalTokens: 3 })!;
    const usageB = lmUsage({ inputTokens: 10, outputTokens: 20, totalTokens: 30 })!;
    const lm = createMockLM([
      { text: JSON.stringify({ answer: "A" }), usage: usageA },
      { text: JSON.stringify({ answer: "B" }), usage: usageB }
    ], { modelId: "mock/peak" });
    const tracker = createUsageTracker();
    const predict = new Predict("question -> answer");

    await predict({ question: "q1" }, { lm, usageTracker: tracker });
    await predict({ question: "q2" }, { lm, usageTracker: tracker });

    expect(tracker.entries()).toEqual([
      { usage: usageA, modelId: "mock/peak", provider: "mock" },
      { usage: usageB, modelId: "mock/peak", provider: "mock" }
    ]);
    expect(Math.max(...tracker.entries().map((entry) => entry.usage.totalTokens))).toBe(30);
  });
});

describe("prediction.lmUsage", () => {
  it("attaches usage from a single Predict call", async () => {
    const usage = lmUsage({ inputTokens: 10, outputTokens: 5 })!;
    const lm = createMockLM([{ text: JSON.stringify({ answer: "Paris" }), usage }]);
    const predict = new Predict("question -> answer");

    const prediction = await predict({ question: "Capital?" }, { lm });

    expect(prediction.lmUsage).toEqual(usage);
  });

  it("leaves lmUsage undefined when the lm omits usage", async () => {
    const lm = createMockLM([{ text: JSON.stringify({ answer: "Paris" }) }]);
    const predict = new Predict("question -> answer");

    const prediction = await predict({ question: "Capital?" }, { lm });

    expect(prediction.lmUsage).toBeUndefined();
  });

  it("sums nested module calls and shared trackers", async () => {
    const usageA = lmUsage({ inputTokens: 1, outputTokens: 2 })!;
    const usageB = lmUsage({ inputTokens: 3, outputTokens: 4 })!;
    const lm = createMockLM([
      { text: JSON.stringify({ answer: "A" }), usage: usageA },
      { text: JSON.stringify({ answer: "B" }), usage: usageB }
    ]);

    const childA = new Predict("question -> answer");
    const childB = new Predict("question -> answer");
    const Parent = defineModule(() => ({
      name: "Parent",
      async forward(inputs: { question: string }, context) {
        const a = await childA(inputs, context);
        const b = await childB(inputs, context);
        return new Prediction({ answer: `${a.values.answer}+${b.values.answer}` });
      }
    }));

    const shared = createUsageTracker();
    const parent = new Parent();
    const first = await parent({ question: "q" }, { lm, usageTracker: shared });
    expect(first.lmUsage).toEqual(addUsage(usageA, usageB));
    expect(shared.total()).toEqual(addUsage(usageA, usageB));

    const usageC = lmUsage({ inputTokens: 5, outputTokens: 6 })!;
    const lm2 = createMockLM([
      { text: JSON.stringify({ answer: "C" }), usage: usageC },
      { text: JSON.stringify({ answer: "D" }), usage: lmUsage({ inputTokens: 0, outputTokens: 0 })! }
    ]);
    const second = await parent({ question: "q2" }, { lm: lm2, usageTracker: shared });
    expect(second.lmUsage).toEqual(addUsage(usageC, lmUsage({ inputTokens: 0, outputTokens: 0 })));
    expect(shared.total()).toEqual(addUsage(first.lmUsage, second.lmUsage));
  });

  it("does not wrap usage scopes for bare forward", async () => {
    const usage = lmUsage({ inputTokens: 1, outputTokens: 1 })!;
    const lm = createMockLM([{ text: JSON.stringify({ answer: "x" }), usage }]);
    const predict = new Predict("question -> answer");
    const tracker = createUsageTracker();

    const prediction = await predict.forward({ question: "q" }, { lm, usageTracker: tracker });

    expect(prediction.lmUsage).toBeUndefined();
    expect(tracker.total()).toEqual(usage);
  });

  it("does not overwrite an explicit lmUsage", async () => {
    const Module = defineModule(() => ({
      name: "Explicit",
      async forward(_inputs: Record<string, never>, context) {
        const child = new Predict("question -> answer");
        await child({ question: "q" }, context);
        return new Prediction(
          { answer: "ok" },
          { lmUsage: lmUsage({ inputTokens: 9, outputTokens: 9 }) },
        );
      }
    }));
    const lm = createMockLM([{
      text: JSON.stringify({ answer: "child" }),
      usage: lmUsage({ inputTokens: 1, outputTokens: 1 })
    }]);

    const prediction = await new Module()({}, { lm });

    expect(prediction.lmUsage).toEqual({
      inputTokens: 9,
      outputTokens: 9,
      totalTokens: 18
    });
  });

  it("sums ReAct turns into one prediction.lmUsage", async () => {
    const usage1 = lmUsage({ inputTokens: 2, outputTokens: 3 })!;
    const usage2 = lmUsage({ inputTokens: 4, outputTokens: 5 })!;
    const lm = createMockLM([
      {
        text: "",
        usage: usage1,
        toolCalls: [{
          id: "call-lookup",
          name: "lookup",
          args: JSON.stringify({ query: "capital" })
        }]
      },
      {
        text: "",
        usage: usage2,
        toolCalls: [{
          id: "call-submit",
          name: "submit",
          args: JSON.stringify({ answer: "Paris" })
        }]
      }
    ], { supports: ["tools"] });

    const agent = new ReAct("question -> answer", {
      maxIters: 4,
      tools: [{
        name: "lookup",
        description: "Look up a short fact.",
        parameters: schema.object({ query: schema.string() }),
        execute: ({ query }: { query: string }) => ({ fact: query })
      }]
    });

    const prediction = await agent({ question: "Capital?" }, { lm });

    expect(prediction.lmUsage).toEqual(addUsage(usage1, usage2));
  });
});
