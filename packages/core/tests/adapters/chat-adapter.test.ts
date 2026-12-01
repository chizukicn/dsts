import { describe, expect, it } from "vitest";
import { ChatAdapter } from "../../src/adapters/chat-adapter";
import { Example } from "../../src/primitives/example";
import { Signature } from "../../src/signatures/signature";

describe("chatAdapter", () => {
  const signature = Signature.with("question -> answer");
  const adapter = new ChatAdapter();

  it("formats system, demo, and user messages", () => {
    const messages = adapter.format(
      signature,
      [new Example({ question: "2+2?" }, { answer: "4" })],
      { question: "capital of france?" },
    );

    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("[[ ## question ## ]]");
    expect(messages[1]).toMatchObject({
      role: "user",
      content: "[[ ## question ## ]]\n2+2?"
    });
    expect(messages[2]).toMatchObject({
      role: "assistant",
      content: "[[ ## answer ## ]]\n4\n\n[[ ## completed ## ]]"
    });
    expect(messages.at(-1)?.content).toContain("capital of france?");
    expect(messages.at(-1)?.content).toContain("[[ ## completed ## ]]");
  });

  it("parses marked completions", () => {
    expect(adapter.parse(signature, "[[ ## answer ## ]]\nParis\n\n[[ ## completed ## ]]")).toEqual({
      answer: "Paris"
    });
  });

  it("rejects malformed completions", () => {
    const fieldsSignature = Signature.with({
      inputFields: { question: { type: "string" } },
      outputFields: { answer: { type: "string" } }
    });

    expect(() => adapter.parse(signature, "Paris")).toThrow(/Expected ChatAdapter field markers/);
    expect(() => adapter.parse(signature, "[[ ## answer ## ]]\nParis\n\n[[ ## completed ## ]]\nextra")).toThrow(
      /Expected completed marker/,
    );
    expect(() => adapter.parse(fieldsSignature, "[[ ## other ## ]]\nx\n\n[[ ## completed ## ]]")).toThrow(
      /Unexpected output field/,
    );
  });
});
