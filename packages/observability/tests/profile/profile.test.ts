import { describe, expect, it } from "vitest";
import {
  encodeAttribute,
  flattenMeta,
  genAiAttributes,
  lmOutputUsage,
  toolMeta,
  usageAttributes
} from "../../src/profile";

describe("lmOutputUsage", () => {
  it("reads usage from lm outputs only", () => {
    expect(lmOutputUsage({
      kind: "lm",
      output: { usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } }
    })).toEqual({ inputTokens: 1, outputTokens: 2, totalTokens: 3 });
    expect(lmOutputUsage({ kind: "module", output: { usage: { inputTokens: 1 } } })).toBeUndefined();
    expect(lmOutputUsage({ kind: "lm", output: { usage: { totalTokens: 3 } } })).toBeUndefined();
  });
});

describe("usageAttributes / genAiAttributes", () => {
  it("maps usage and call details onto backend attributes", () => {
    expect(usageAttributes({
      inputTokens: 1,
      outputTokens: 2,
      totalTokens: 3,
      cachedInputTokens: 4,
      reasoningTokens: 5
    })).toMatchObject({
      "gen_ai.usage.input_tokens": 1,
      "gen_ai.usage.output_tokens": 2,
      "gen_ai.usage.cache_read.input_tokens": 4,
      "mlflow.chat.tokenUsage": {
        input_tokens: 1,
        output_tokens: 2,
        total_tokens: 3,
        cache_read_input_tokens: 4,
        reasoning_tokens: 5
      }
    });

    expect(genAiAttributes({
      kind: "lm",
      name: "chat",
      model: "gpt",
      provider: "openai"
    })).toEqual({
      "gen_ai.operation.name": "chat",
      "gen_ai.request.model": "gpt",
      "gen_ai.provider.name": "openai"
    });
    expect(genAiAttributes({
      kind: "tool",
      name: "search",
      meta: { tool: { name: "web_search" } }
    })).toEqual({
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.tool.name": "web_search"
    });
  });
});

describe("toolMeta / flattenMeta / encodeAttribute", () => {
  it("flattens tool metadata and encodes attribute values", () => {
    const event = {
      kind: "tool" as const,
      name: "search",
      meta: {
        tool: { name: "web", description: "Search the web", parameters: { q: "x" } },
        extra: true,
        skip: undefined
      }
    };
    expect(toolMeta(event)).toEqual({
      name: "web",
      description: "Search the web",
      parameters: { q: "x" }
    });
    expect(flattenMeta(event)).toEqual({
      extra: true,
      name: "web",
      description: "Search the web",
      parameters: { q: "x" }
    });
    expect(encodeAttribute("hi")).toBe("\"hi\"");
    expect(encodeAttribute(1)).toBe(1);
    expect(encodeAttribute({ a: 1 })).toBe("{\"a\":1}");
  });
});
