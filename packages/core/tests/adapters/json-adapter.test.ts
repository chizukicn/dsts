import type { LM } from "../../src/clients/lm";
import { describe, expect, it } from "vitest";
import { JSONAdapter } from "../../src/adapters/json-adapter";
import { Example } from "../../src/primitives/example";
import { ToolCalls, Tools } from "../../src/primitives/tool";
import { schema } from "../../src/signatures/schema";
import { Signature } from "../../src/signatures/signature";

describe("jSONAdapter", () => {
  const signature = Signature.with("question -> answer");
  const adapter = new JSONAdapter();

  it("retries native tools on the next call after a text fallback", async () => {
    const toolSignature = Signature.with({
      inputFields: schema.object({ available: Tools }),
      outputFields: schema.object({ calls: ToolCalls })
    });
    const values = { available: [{ name: "lookup", description: "Look up a value", parameters: { type: "object" } }] };
    const toolCall = { id: "native", name: "lookup", args: "{}" };
    const attempts: boolean[] = [];
    const lm: LM = {
      supports: () => ["tools"],
      async generate(request) {
        attempts.push(Boolean(request.tools));
        if (attempts.length === 1) {
          return { text: "No tool calls" };
        }
        return request.tools ? { text: "", toolCalls: [toolCall] } : { text: "{\"calls\":[]}" };
      }
    };

    await expect(adapter.call(lm, toolSignature, [], values)).resolves.toEqual({ calls: [] });
    await expect(new JSONAdapter().call(lm, toolSignature, [], values)).resolves.toEqual({ calls: [toolCall] });
    expect(attempts).toEqual([true, false, true]);
  });

  it.each([true, false])("streams tool output without a run registry when native tools are %s", async (nativeTools) => {
    const toolSignature = Signature.with({
      inputFields: schema.object({ available: Tools }),
      outputFields: schema.object({ calls: ToolCalls })
    });
    const call = { id: "native", name: "lookup", args: "{}" };
    const lm: LM = {
      supports: () => ["tools", "streaming"],
      async generate() {
        throw new Error("Expected streaming");
      },
      async* stream(request) {
        expect(Boolean(request.tools)).toBe(nativeTools);
        if (nativeTools) {
          yield { type: "tool-call-delta", index: 0, call };
        } else {
          yield { type: "text-delta", delta: JSON.stringify({ calls: [call] }) };
        }
        yield { type: "finish" };
      }
    };
    const values = { available: [{ name: "lookup", description: "Look up a value", parameters: { type: "object" } }] };
    await expect(new JSONAdapter({ nativeTools }).call(lm, toolSignature, [], values, {
      callbacks: [{ onToolStart() {} }]
    })).resolves.toEqual({ calls: [call] });
  });

  it("formats messages with a JSON assistant demo", () => {
    const messages = adapter.format(
      signature,
      [new Example({ question: "hi" }, { answer: "hello" })],
      { question: "bye" },
    );

    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("JSON object");
    expect(messages[2]).toEqual({
      role: "assistant",
      content: JSON.stringify({ answer: "hello" }, undefined, 2)
    });
    expect(messages.at(-1)?.content).toContain("Respond with a JSON object");
  });

  it("parses raw and fenced JSON completions", () => {
    expect(adapter.parse(signature, "{\"answer\":\"ok\"}")).toEqual({ answer: "ok" });
    expect(adapter.parse(signature, "```json\n{\"answer\":\"fenced\"}\n```")).toEqual({
      answer: "fenced"
    });
  });

  it("rejects non-object JSON", () => {
    expect(() => adapter.parse(signature, "[1]")).toThrow(/expects an object/);
  });
});
