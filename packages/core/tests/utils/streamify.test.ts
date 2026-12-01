import type { ReActPrediction } from "../../src/predict/react";
import type { Context } from "../../src/primitives/context";
import type { StreamEvent, StreamifyOptions } from "../../src/streams/streamify";
import { describe, expect, expectTypeOf, it } from "vitest";
import { Predict } from "../../src/predict/predict";
import { ReAct } from "../../src/predict/react";
import { defineModule } from "../../src/primitives/module";
import { Prediction } from "../../src/primitives/prediction";
import { streamify } from "../../src/streams/streamify";

describe("streamify", () => {
  it("types listeners from module output fields and still allows other strings", () => {
    const qa = new Predict("question -> answer");
    streamify(qa, {
      listeners: [
        "answer",
        { field: "answer", predictId: "qa" },
        // ReAct-style / nested fields not on the outer prediction still type-check
        "nextThought",
        { field: "custom" }
      ]
    });
    type Options = Parameters<typeof streamify<{ question: string }, Prediction<{ answer: string }>>>[1];
    expectTypeOf<Options>().toEqualTypeOf<StreamifyOptions<"answer">>();
    expectTypeOf<Options>().not.toEqualTypeOf<StreamifyOptions<never>>();
  });

  it("does not reverse-infer prediction fields from listener names", () => {
    const agent = new ReAct("question -> answer", {
      tools: [{
        name: "noop",
        description: "noop",
        parameters: { type: "object", properties: {} },
        execute: async () => null
      }]
    });
    const stream = streamify(agent, { listeners: ["answer", "nextThought"] });
    expectTypeOf(stream).returns.toEqualTypeOf<
      AsyncGenerator<StreamEvent<ReActPrediction<{ answer: string }>>>
    >();
    type Options = Parameters<typeof streamify<
      { question: string },
      ReActPrediction<{ answer: string }>
    >>[1];
    expectTypeOf<Options>().toEqualTypeOf<StreamifyOptions<"answer">>();
    expectTypeOf<Options>().not.toEqualTypeOf<StreamifyOptions<never>>();
  });

  it("yields field deltas then the final prediction", async () => {
    const Echo = defineModule({
      name: "Echo",
      async forward(inputs: { question: string }, options?: Context) {
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "Hel" });
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "lo" });
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "", end: true });
        return new Prediction({ answer: `Hello ${inputs.question}` });
      }
    });

    const stream = streamify(new Echo(), { listeners: ["answer"] });
    const events = [];
    for await (const event of stream({ question: "world" })) {
      events.push(event);
    }

    expect(events).toEqual([
      { type: "field-delta", field: "answer", delta: "Hel" },
      { type: "field-delta", field: "answer", delta: "lo" },
      { type: "prediction", prediction: expect.objectContaining({ values: { answer: "Hello world" } }) }
    ]);
  });

  it("matches every predictId when listeners omit predictId", async () => {
    const Echo = defineModule({
      name: "Echo",
      async forward(_inputs: { question: string }, options?: Context) {
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "a", predictId: "step1" });
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "b", predictId: "step2" });
        return new Prediction({ answer: "ab" });
      }
    });

    const stream = streamify(new Echo(), { listeners: ["answer"] });
    const events = [];
    for await (const event of stream({ question: "q" })) {
      events.push(event);
    }

    expect(events).toEqual([
      { type: "field-delta", field: "answer", delta: "a", predictId: "step1" },
      { type: "field-delta", field: "answer", delta: "b", predictId: "step2" },
      { type: "prediction", prediction: expect.objectContaining({ values: { answer: "ab" } }) }
    ]);
  });

  it("filters field deltas by predictId when listeners are scoped", async () => {
    const Pipeline = defineModule({
      name: "Pipeline",
      async forward(_inputs: { question: string }, options?: Context) {
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "from-a", predictId: "a" });
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "from-b", predictId: "b" });
        return new Prediction({ answer: "done" });
      }
    });

    const stream = streamify(new Pipeline(), {
      listeners: [{ field: "answer", predictId: "a" }]
    });
    const events = [];
    for await (const event of stream({ question: "q" })) {
      events.push(event);
    }

    expect(events).toEqual([
      { type: "field-delta", field: "answer", delta: "from-a", predictId: "a" },
      { type: "prediction", prediction: expect.objectContaining({ values: { answer: "done" } }) }
    ]);
  });

  it("propagates module failures through the stream", async () => {
    const Boom = defineModule({
      name: "Boom",
      async forward(): Promise<Prediction<{ answer: string }>> {
        throw new Error("boom");
      }
    });
    const stream = streamify(new Boom(), { listeners: ["answer"] });
    await expect(async () => {
      for await (const _event of stream({})) {
        // drain
      }
    }).rejects.toThrow("boom");
  });

  it("aborts when the caller stops iterating early", async () => {
    let aborted = false;
    const Slow = defineModule({
      name: "Slow",
      async forward(_inputs: Record<string, never>, options?: Context) {
        await options?.stream?.emit({ type: "field-delta", field: "answer", delta: "x" });
        await new Promise<void>((resolve, reject) => {
          const signal = options?.abortSignal;
          if (!signal) {
            resolve();
            return;
          }
          if (signal.aborted) {
            aborted = true;
            reject(signal.reason ?? new Error("aborted"));
            return;
          }
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(signal.reason ?? new Error("aborted"));
          }, { once: true });
        });
        return new Prediction({ answer: "done" });
      }
    });

    const stream = streamify(new Slow(), { listeners: ["answer"] });
    const iterator = stream({});
    expect((await iterator.next()).value).toEqual({
      type: "field-delta",
      field: "answer",
      delta: "x"
    });
    await iterator.return?.(undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(aborted).toBe(true);
  });
});
