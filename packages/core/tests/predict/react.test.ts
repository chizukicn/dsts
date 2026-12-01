import type { LM } from "../../src/clients/lm";
import { describe, expect, expectTypeOf, it } from "vitest";
import { ChatAdapter } from "../../src/adapters/chat-adapter";
import { JSONAdapter } from "../../src/adapters/json-adapter";
import { ToolCallStream } from "../../src/clients/provider-utils";
import { ReAct } from "../../src/predict/react";
import { defineTool } from "../../src/primitives/tool";
import { schema } from "../../src/signatures/schema";
import { Signature } from "../../src/signatures/signature";
import { streamify } from "../../src/streams/streamify";
import { createMockLM } from "../helpers/mock-lm";

const lookupTool = {
  name: "lookup",
  description: "Look up a short fact.",
  parameters: schema.object({ query: schema.string() }),
  execute: ({ query }: { query: string }) => ({ fact: `known:${query}` })
} as const;

function agent(maxIters = 4) {
  return new ReAct("question -> answer", {
    maxIters,
    tools: [lookupTool]
  });
}

describe("react", () => {
  it("infers module inputs and outputs from both signature forms", () => {
    const inline = agent();
    expectTypeOf(inline).parameter(0).toEqualTypeOf<{ question: string }>();
    expectTypeOf<Awaited<ReturnType<typeof inline>>["values"]>().toEqualTypeOf<Readonly<{ answer: string }>>();

    const signature = Signature.with({
      inputFields: schema.object({ count: schema.number() }),
      outputFields: schema.object({ valid: schema.boolean() })
    });
    const structured = new ReAct(signature, { tools: [lookupTool] });
    expectTypeOf(structured.signature).toEqualTypeOf<typeof signature>();
    expectTypeOf(structured.forward).parameter(0).toEqualTypeOf<{ count: number }>();
    expectTypeOf<Awaited<ReturnType<typeof structured>>["values"]>().toEqualTypeOf<Readonly<{ valid: boolean }>>();
  });

  it("forwards predictId to the inner Predict", () => {
    const react = new ReAct("question -> answer", {
      tools: [lookupTool],
      predictId: "react"
    });
    expect(react.predict.predictId).toBe("react");
  });

  it("uses native tool calls when the lm advertises tools", async () => {
    const lm = createMockLM([
      {
        text: "",
        toolCalls: [{
          id: "call-lookup",
          name: "lookup",
          args: JSON.stringify({ query: "capital" })
        }]
      },
      {
        text: "",
        toolCalls: [{
          id: "call-submit",
          name: "submit",
          args: JSON.stringify({ answer: "Paris" })
        }]
      }
    ], { supports: ["tools", "streaming"] });

    const prediction = await agent()({ question: "Capital?" }, {
      lm: {
        ...lm,
        stream() {
          throw new Error("Expected generate without streaming subscribers");
        }
      }
    });

    expect(prediction.values).toEqual({ answer: "Paris" });
    expect(prediction.history).toHaveLength(2);
    const lookup = prediction.history[0]?.results[0];
    expect(lookup).toMatchObject({
      call: { name: "lookup", args: JSON.stringify({ query: "capital" }) },
      content: JSON.stringify({ fact: "known:capital" }),
      isError: false
    });
    expect(lookup?.call.id).toMatch(/^call-/);
    expect(prediction.history[1]?.results[0]?.call.name).toBe("submit");
    expect(lm.requests).toHaveLength(2);
    expect(lm.requests[0]?.tools?.map((tool) => tool.name)).toEqual(["lookup", "submit"]);
    expect(lm.requests[1]?.messages.some((message) =>
      message.role === "tool" && message.toolCallId === lookup?.call.id)).toBe(true);
  });

  it("publishes one start with independent input streams and one final result", async () => {
    const deltas: string[] = [];
    const events: unknown[] = [];
    const moduleIds: string[] = [];
    const toolParents: (string | undefined)[] = [];
    let markInputReady!: () => void;
    const inputReady = new Promise<void>((resolve) => {
      markInputReady = resolve;
    });
    const tool = defineTool("lookup", {
      description: lookupTool.description,
      parameters: lookupTool.parameters
    }, ({ query }) => ({ fact: `known:${query}` }));
    const lm: LM = {
      supports: () => ["tools", "streaming"],
      async generate() {
        throw new Error("Expected streaming");
      },
      async* stream(request) {
        const calls = new ToolCallStream();
        if (request.messages.some((message) => message.role === "tool")) {
          yield calls.push({ type: "complete", call: { id: "2", name: "submit", args: JSON.stringify({ answer: "Paris" }) } });
        } else {
          yield calls.push({ type: "start", id: "1", name: "lookup" });
          if (events.length !== 1) {
            throw new Error("Expected the start callback before any arguments");
          }
          yield calls.push({ type: "delta", id: "1", delta: "{\"query\":" });
          yield calls.push({ type: "delta", id: "1", delta: "\"capital\"}" });
          yield calls.push({ type: "complete", call: { id: "1", name: "lookup", args: JSON.stringify({ query: "capital" }) } });
          await inputReady;
        }
        yield { type: "finish", response: { text: "", toolCalls: calls.finish() } };
      }
    };
    const react = new ReAct("question -> answer", { tools: [tool] });
    const prediction = await react({ question: "Capital?" }, {
      lm,
      callbacks: [{
        onModuleStart({ id }) {
          moduleIds.push(id);
        },
        async onToolStart({ toolCallId, name, input, parentId }) {
          if (name === "lookup") {
            toolParents.push(parentId);
            events.push(["start", toolCallId]);
            for await (const delta of input.deltas) {
              deltas.push(delta);
            }
            events.push(["ready", toolCallId, await input.ready]);
          }
        },
        onToolEnd(event) {
          if (event.name === "lookup" && event.status === "success") {
            events.push(["end", event.toolCallId, event.output]);
          }
        }
      }, {
        async onToolStart({ name, input }) {
          if (name === "lookup") {
            const complete = await input.ready;
            markInputReady();
            let text = "";
            for await (const delta of input.deltas) {
              text += delta;
            }
            events.push(["second", complete, text]);
          }
        }
      }]
    });

    const toolCallId = prediction.history[0]?.results[0]?.call.id;
    expect(moduleIds.length).toBeGreaterThan(1);
    expect(toolParents).toEqual([moduleIds[0]]);
    const args = { query: "capital" };
    expect(toolCallId).toMatch(/^call-/);
    expect(deltas).toEqual(["{\"query\":", "\"capital\"}"]);
    expect(events.slice(1, -1)).toEqual(expect.arrayContaining([
      ["ready", toolCallId, args],
      ["second", args, JSON.stringify(args)]
    ]));
    expect(events[0]).toEqual(["start", toolCallId]);
    expect(events.at(-1)).toEqual(["end", toolCallId, { fact: "known:capital" }]);
    expect(prediction.values).toEqual({ answer: "Paris" });
  });

  it("streams submit fields through its tool input subscription", async () => {
    const lm: LM = {
      supports: () => ["tools", "streaming"],
      async generate() {
        throw new Error("Expected streaming");
      },
      async* stream() {
        const calls = new ToolCallStream();
        yield calls.push({ type: "start", id: "submit", name: "submit" });
        yield calls.push({ type: "delta", id: "submit", delta: "{\"answer\":\"Par" });
        yield calls.push({ type: "delta", id: "submit", delta: "is\"}" });
        yield calls.push({ type: "complete", call: { id: "submit", name: "submit", args: "{\"answer\":\"Paris\"}" } });
        yield { type: "finish", response: { text: "", toolCalls: calls.finish() } };
      }
    };
    const chat = streamify(agent(), { listeners: ["answer"] });
    const deltas: string[] = [];
    for await (const event of chat({ question: "Capital?" }, { lm })) {
      if (event.type === "field-delta") {
        deltas.push(event.delta);
      }
    }
    expect(deltas).toEqual(["Par", "is"]);
  });

  it.each(["json", "chat"] as const)("streams simulated tool arguments through the %s adapter", async (format) => {
    const isChat = format === "chat";
    const adapter = isChat ? new ChatAdapter() : new JSONAdapter();
    const chunks: string[] = [];
    const inputs: unknown[] = [];
    const started: string[] = [];
    const finished: string[] = [];
    const moduleIds: string[] = [];
    const toolParents: (string | undefined)[] = [];
    let release!: () => void;
    const previewed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let turns = 0;
    const args = JSON.stringify({ query: "A \"quote\", a backslash \\ and an emoji 😀" });
    const argsFirst = JSON.stringify({ query: "args first" });
    const fence = String.fromCharCode(96).repeat(3);
    const prefix = isChat
      ? "[[ ## nextThought ## ]]\nwork\n[[ ## toolCalls ## ]]\n["
      : `${fence}json\n{"nextThought":"work","toolCalls":[`;
    const suffix = isChat ? "]\n[[ ## completed ## ]]" : `]}\n${fence}`;
    const lm: LM = {
      supports: () => ["streaming"],
      async generate() {
        throw new Error("Expected text streaming");
      },
      async* stream(request) {
        expect(request.tools).toBeUndefined();
        const send = (delta: string) => ({ type: "text-delta" as const, delta });
        if (turns++ === 0) {
          for (const fragment of [prefix.slice(0, 4), prefix.slice(4), "{\"name\":\"look", "up\",\"args\":"]) {
            yield send(fragment);
          }
          expect(started).toHaveLength(1);
          // Split the model stream inside a JSON escape and across the emoji's UTF-16 pair.
          const quoted = JSON.stringify(args).replace("😀", "\\ud83d\\ude00");
          yield send(quoted.slice(0, 6));
          await previewed;
          for (const char of quoted.slice(6)) {
            yield send(char);
          }
          yield send(`},${JSON.stringify({ args: argsFirst, name: "lookup" })}${suffix}`);
        } else {
          yield send(prefix + JSON.stringify({ name: "submit", args: JSON.stringify({ answer: "Done" }) }) + suffix);
        }
        yield { type: "finish" };
      }
    };
    const chat = streamify(agent(), { listeners: ["answer", "nextThought"] });
    const events = chat({ question: "Look it up" }, {
      lm,
      adapter,
      callbacks: [{
        onModuleStart({ id }) {
          moduleIds.push(id);
        },
        async onToolStart(event) {
          if (event.name === "lookup") {
            toolParents.push(event.parentId);
            started.push(event.toolCallId);
            let text = "";
            for await (const delta of event.input.deltas) {
              text += delta;
              release();
            }
            chunks.push(text);
            inputs.push(await event.input.ready);
          }
        },
        onToolEnd(event) {
          if (event.name === "lookup" && event.status === "success") {
            finished.push(event.toolCallId);
          }
        }
      }]
    });
    const answer: string[] = [];
    let returnedIds: readonly string[] | undefined;
    for await (const event of events) {
      if (event.type === "prediction") {
        expect(event.prediction.values.answer).toBe("Done");
        returnedIds = event.prediction.history[0]?.results.map(({ call }) => call.id);
      } else if (event.field === "answer") {
        answer.push(event.delta);
      }
    }
    expect(answer.join("")).toBe("Done");
    expect(moduleIds.length).toBeGreaterThan(1);
    expect(toolParents).toEqual([moduleIds[0], moduleIds[0]]);
    expect(started).toEqual(returnedIds);
    expect(finished.sort()).toEqual([...started].sort());
    expect(chunks.sort()).toEqual([args, argsFirst].sort());
    expect(inputs).toEqual(expect.arrayContaining([JSON.parse(args), JSON.parse(argsFirst)]));
  });

  it("streams ChatAdapter reasoning and submit text before the model finishes", async () => {
    let release!: () => void;
    const answerStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lm: LM = {
      supports: () => ["streaming"],
      async generate() {
        throw new Error("Expected text streaming");
      },
      async* stream() {
        yield { type: "text-delta", delta: "[[ ## nextThought ## ]]\nThink " };
        yield { type: "text-delta", delta: "first\n[[ ## tool" };
        yield { type: "text-delta", delta: "Calls ## ]]\n[{\"name\":\"submit\",\"args\":\"{\\\"answer\\\":\\\"Par" };
        await answerStarted;
        yield { type: "text-delta", delta: "is\\\"}\"}]\n[[ ## completed ## ]]" };
        yield { type: "finish" };
      }
    };
    const chat = streamify(agent(), { listeners: ["answer", "nextThought"] });
    const events: string[] = [];
    for await (const event of chat({ question: "Capital?" }, { lm, adapter: new ChatAdapter() })) {
      events.push(event.type === "field-delta" ? `${event.field}:${event.delta}` : event.type);
      if (event.type === "field-delta" && event.field === "answer") {
        release();
      }
    }
    expect(events).toEqual(["nextThought:Think", "nextThought: first", "answer:Par", "answer:is", "prediction"]);
  });

  it("publishes reasoning before the validated submit answer when arguments arrive first", async () => {
    const lm: LM = {
      supports: () => ["streaming"],
      async generate() {
        throw new Error("Expected text streaming");
      },
      async* stream() {
        const calls = JSON.stringify([{ name: "submit", args: JSON.stringify({ answer: "Paris" }) }]);
        yield { type: "text-delta", delta: `{"toolCalls":${calls},` };
        yield { type: "text-delta", delta: "\"nextThought\":\"Ready to " };
        yield { type: "text-delta", delta: "submit\"}" };
        yield { type: "finish" };
      }
    };
    const chat = streamify(agent(), { listeners: ["answer", "nextThought"] });
    const events: string[] = [];
    for await (const event of chat({ question: "Capital?" }, { lm })) {
      events.push(event.type === "field-delta" ? `${event.field}:${event.delta}` : event.type);
    }
    expect(events).toEqual(["nextThought:Ready to ", "nextThought:submit", "answer:Paris", "prediction"]);
  });

  it("ends a simulated tool preview without executing it if the final reply is invalid", async () => {
    const args = JSON.stringify({ query: "never run" });
    const calls = JSON.stringify([{ name: "lookup", args }]);
    const starts: string[] = [];
    const ends: { id: string; status: string }[] = [];
    let executions = 0;
    const react = new ReAct("question -> answer", {
      tools: [{ ...lookupTool, execute: () => ++executions }]
    });
    const lm: LM = {
      supports: () => ["streaming"],
      async generate() {
        throw new Error("Expected text streaming");
      },
      async* stream() {
        yield { type: "text-delta", delta: `{"nextThought":"work","toolCalls":${calls}` };
        yield { type: "finish" };
      }
    };
    await expect(react({ question: "Look it up" }, {
      lm,
      callbacks: [{
        onToolStart({ toolCallId }) {
          starts.push(toolCallId);
        },
        onToolEnd({ toolCallId, status }) {
          ends.push({ id: toolCallId, status });
        }
      }]
    })).rejects.toThrow();
    expect(starts).toHaveLength(1);
    expect(ends).toEqual([{ id: starts[0], status: "error" }]);
    expect(executions).toBe(0);
  });

  it("uses simulated tool calls from completion json when tools are not native", async () => {
    const lm = createMockLM([
      {
        text: JSON.stringify({
          nextThought: "Need a lookup.",
          toolCalls: [{ name: "lookup", args: JSON.stringify({ query: "capital" }) }]
        })
      },
      {
        text: JSON.stringify({
          nextThought: "Ready to answer.",
          toolCalls: [{ name: "submit", args: JSON.stringify({ answer: "Paris" }) }]
        })
      }
    ]);

    const prediction = await agent()(
      { question: "Capital?" },
      { lm, adapter: new JSONAdapter({ nativeTools: false }) },
    );

    expect(prediction.values).toEqual({ answer: "Paris" });
    expect(prediction.history[0]?.results[0]?.call.name).toBe("lookup");
    // Simulated tool calls receive generated ids instead of provider ids.
    expect(prediction.history[0]?.results[0]?.call.id).toMatch(/^call-/);
    expect(prediction.history[0]?.results[0]?.call.id).not.toBe("call-lookup");
    expect(lm.requests.every((request) => request.tools === undefined)).toBe(true);
    expect(lm.requests[0]?.messages.at(-1)?.content).toContain(
      JSON.stringify({ nextThought: "{nextThought}", toolCalls: [{ name: "example_tool", args: JSON.stringify({ key: "value" }) }] }),
    );
    const id = prediction.history[0]?.results[0]?.call.id;
    expect(lm.requests[1]?.messages.slice(-2)).toEqual([
      {
        role: "assistant",
        content: JSON.stringify({
          toolCalls: [{ id, name: "lookup", args: JSON.stringify({ query: "capital" }) }],
          nextThought: "Need a lookup."
        }, undefined, 2)
      },
      {
        role: "user",
        content: `[[ ## toolResults ## ]]\n${JSON.stringify([{ toolCallId: id, content: JSON.stringify({ fact: "known:capital" }) }])}`
      }
    ]);
  });

  it("marks native reasoning on the nextThought channel", async () => {
    const lm = createMockLM([
      {
        text: "",
        reasoning: "Look up the capital first.",
        toolCalls: [{
          id: "call-lookup",
          name: "lookup",
          args: JSON.stringify({ query: "capital" })
        }]
      },
      {
        text: "",
        reasoning: "Submit the looked-up fact.",
        toolCalls: [{
          id: "call-submit",
          name: "submit",
          args: JSON.stringify({ answer: "Paris" })
        }]
      }
    ], { supports: ["tools", "reasoning"] });

    const prediction = await agent()({ question: "Capital?" }, { lm });

    expect(prediction.history[0]?.nextThought).toEqual({
      content: "Look up the capital first.",
      native: true
    });
    expect(prediction.history[1]?.nextThought).toEqual({
      content: "Submit the looked-up fact.",
      native: true
    });
    // Native thought is replayed on the reasoning channel, not assistant content.
    const assistant = lm.requests[1]?.messages.find((message) =>
      message.role === "assistant" && "toolCalls" in message);
    expect(assistant).toMatchObject({
      role: "assistant",
      reasoning: "Look up the capital first.",
      toolCalls: [{ name: "lookup", id: prediction.history[0]?.results[0]?.call.id }]
    });
    expect(assistant && "content" in assistant ? assistant.content : undefined).toBeUndefined();
  });

  it("keeps simulated reasoning on the text channel beside native tools", async () => {
    const lm = createMockLM([
      {
        text: "I should look this up.",
        toolCalls: [{
          id: "call-lookup",
          name: "lookup",
          args: JSON.stringify({ query: "capital" })
        }]
      },
      {
        text: "Now I can submit.",
        toolCalls: [{
          id: "call-submit",
          name: "submit",
          args: JSON.stringify({ answer: "Paris" })
        }]
      }
    ], { supports: ["tools"] });

    const prediction = await agent()({ question: "Capital?" }, { lm });

    expect(prediction.history[0]?.nextThought).toEqual({ content: "I should look this up." });
    expect(prediction.history[0]?.nextThought).not.toHaveProperty("native");
    const assistant = lm.requests[1]?.messages.find((message) =>
      message.role === "assistant" && "toolCalls" in message);
    expect(assistant).toMatchObject({
      role: "assistant",
      content: "I should look this up.",
      toolCalls: [{ name: "lookup", id: prediction.history[0]?.results[0]?.call.id }]
    });
    expect(assistant && "reasoning" in assistant ? assistant.reasoning : undefined).toBeUndefined();
  });

  it("fills simulated reasoning from json when tools are also simulated", async () => {
    const lm = createMockLM([
      {
        text: JSON.stringify({
          nextThought: "Need a lookup.",
          toolCalls: [{ name: "lookup", args: JSON.stringify({ query: "capital" }) }]
        })
      },
      {
        text: JSON.stringify({
          nextThought: "Done.",
          toolCalls: [{ name: "submit", args: JSON.stringify({ answer: "Paris" }) }]
        })
      }
    ]);

    const prediction = await agent()(
      { question: "Capital?" },
      { lm, adapter: new JSONAdapter({ nativeTools: false }) },
    );

    expect(prediction.history.map((turn) => turn.nextThought)).toEqual([
      { content: "Need a lookup." },
      { content: "Done." }
    ]);
    expect(prediction.history.every((turn) => !("native" in (turn.nextThought ?? {})))).toBe(true);
  });

  it("can combine simulated tools with native reasoning", async () => {
    const lm = createMockLM([
      {
        text: JSON.stringify({
          toolCalls: [{ name: "lookup", args: JSON.stringify({ query: "capital" }) }]
        }),
        reasoning: "Use lookup first."
      },
      {
        text: JSON.stringify({
          toolCalls: [{ name: "submit", args: JSON.stringify({ answer: "Paris" }) }]
        }),
        reasoning: "Answer from the tool result."
      }
    ], { supports: ["reasoning"] });

    const prediction = await agent()(
      { question: "Capital?" },
      { lm, adapter: new JSONAdapter({ nativeTools: false }) },
    );

    expect(prediction.values).toEqual({ answer: "Paris" });
    expect(prediction.history[0]?.nextThought).toEqual({
      content: "Use lookup first.",
      native: true
    });
    expect(prediction.history[1]?.nextThought).toEqual({
      content: "Answer from the tool result.",
      native: true
    });
  });

  it("surfaces tool execution failures as tool results and continues", async () => {
    const lm = createMockLM([
      {
        text: "",
        toolCalls: [{
          id: "call-lookup",
          name: "lookup",
          args: JSON.stringify({ query: "boom" })
        }]
      },
      {
        text: "",
        toolCalls: [{
          id: "call-submit",
          name: "submit",
          args: JSON.stringify({ answer: "recovered" })
        }]
      }
    ], { supports: ["tools"] });

    const broken = new ReAct("question -> answer", {
      maxIters: 4,
      tools: [{
        name: "lookup",
        description: "Always fails",
        parameters: schema.object({ query: schema.string() }),
        execute: () => {
          throw new Error("lookup failed");
        }
      }]
    });

    const prediction = await broken({ question: "q" }, { lm });
    expect(prediction.history[0]?.results[0]).toMatchObject({
      isError: true,
      content: "lookup failed"
    });
    expect(prediction.values).toEqual({ answer: "recovered" });
  });

  it("reports empty tool lists after asking the model to submit on its final turn", async () => {
    const empty = { text: JSON.stringify({ nextThought: "Ready", toolCalls: [] }) };
    const lm = createMockLM([empty, empty]);
    await expect(agent()({ question: "Capital?" }, { lm })).rejects.toThrow(
      /the final model reply contained no tool calls/,
    );
    expect(lm.requests).toHaveLength(2);
    const finalTurn = String(lm.requests[1]?.messages.at(-1)?.content);
    expect(finalTurn).toContain("No turns remain.");
    expect(finalTurn).toContain("\"name\":\"submit\"");
    expect(finalTurn).not.toContain("\"name\":\"lookup\"");
  });

  it("throws when the turn budget ends without submit", async () => {
    const lookup = {
      text: "",
      toolCalls: [{
        id: "call-lookup",
        name: "lookup",
        args: JSON.stringify({ query: "again" })
      }]
    };
    // maxIters=1 still evaluates the final forced-submit turn.
    const lm = createMockLM([lookup, lookup], { supports: ["tools"] });

    await expect(agent(1)({ question: "q" }, { lm })).rejects.toThrow(/without a valid submit/);
  });
});
