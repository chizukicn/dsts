import { describe, expect, it } from "vitest";
import { ChatAdapter } from "../../src/adapters/chat-adapter";
import { endpoint } from "../../src/clients/http";
import { lmUsage } from "../../src/clients/lm";
import { Code } from "../../src/primitives/code";
import { Image } from "../../src/primitives/image";
import { Reasoning } from "../../src/primitives/reasoning";
import { TurnBudget } from "../../src/primitives/turn-budget";
import {
  getAdapterContent,
  getClassTypeProtocol,
  isClassType,
  typeSchema
} from "../../src/primitives/type";
import { schema } from "../../src/signatures/schema";
import { Signature } from "../../src/signatures/signature";

describe("code", () => {
  const field = schema.type(Code, { language: "ts" });

  it("parses fenced and plain source into Code instances", () => {
    const fenced = field["~standard"].validate("```ts\nconst x = 1\n```");
    if (fenced.issues) {
      throw new Error("expected success");
    }
    expect(fenced.value).toBeInstanceOf(Code);
    expect(fenced).toEqual({
      value: expect.objectContaining({ text: "const x = 1", language: "ts" })
    });
    expect(field["~standard"].validate("const y = 2")).toEqual({
      value: expect.objectContaining({ text: "const y = 2", language: "ts" })
    });
  });

  it("rejects mismatched languages and formats with durable fences", () => {
    expect(field["~standard"].validate("```js\n1\n```").issues?.[0]?.message).toMatch(/Expected ts code/);
    const parsed = field["~standard"].validate("const nested = `hi`");
    if (parsed.issues) {
      throw new Error("expected success");
    }
    expect(parsed.value).toBeInstanceOf(Code);
    expect(getAdapterContent(parsed.value)).toEqual({
      type: "text",
      text: "```ts\nconst nested = `hi`\n```"
    });
  });
});

describe("image", () => {
  const field = schema.type(Image);

  it("accepts http(s) and image data urls", () => {
    const https = field["~standard"].validate("https://example.com/a.png");
    if (https.issues) {
      throw new Error("expected success");
    }
    expect(https.value).toBeInstanceOf(Image);
    expect(https).toEqual({
      value: expect.objectContaining({ url: "https://example.com/a.png" })
    });
    expect(field["~standard"].validate("data:image/png;base64,abcd")).toEqual({
      value: expect.objectContaining({ url: "data:image/png;base64,abcd" })
    });
  });

  it("accepts already-parsed image values for re-validation", () => {
    const fromObject = field["~standard"].validate({ url: "https://example.com/a.png" });
    const fromInstance = field["~standard"].validate(new Image("https://example.com/a.png"));
    if (fromObject.issues || fromInstance.issues) {
      throw new Error("expected success");
    }
    expect(fromObject.value).toBeInstanceOf(Image);
    expect(fromInstance.value).toBeInstanceOf(Image);
  });

  it("rejects credentialed or non-http urls", () => {
    expect(field["~standard"].validate("https://user:pass@example.com/a.png").issues).toBeTruthy();
    expect(field["~standard"].validate("ftp://example.com/a.png").issues).toBeTruthy();
    expect(field["~standard"].validate({ url: "ftp://example.com/a.png" }).issues).toBeTruthy();
  });
});

describe("reasoning", () => {
  const field = schema.type(Reasoning);

  it("accepts strings and native tagged objects", () => {
    const text = field["~standard"].validate("think");
    if (text.issues) {
      throw new Error("expected success");
    }
    expect(text.value).toBeInstanceOf(Reasoning);
    expect(text).toEqual({
      value: expect.objectContaining({ content: "think" })
    });
    expect(field["~standard"].validate({ content: "think", native: true })).toEqual({
      value: expect.objectContaining({ content: "think", native: true })
    });
    expect(getAdapterContent(text.value)).toEqual({ type: "text", text: "think" });
  });
});

describe("turnBudget", () => {
  const field = schema.type(TurnBudget);

  it("is a constructible class and a TypeDefinition", () => {
    expect(typeSchema in TurnBudget).toBe(true);
    const budget = new TurnBudget(3);
    expect(budget).toBeInstanceOf(TurnBudget);
    expect(budget).toEqual({ max: 3, remaining: 3 });
    expect(budget.consume()).toEqual({ max: 3, remaining: 2 });
    expect(budget.reset(0)).toEqual({ max: 3, remaining: 0 });
    expect(budget.consume().reset()).toEqual({ max: 3, remaining: 3 });
    expect(new TurnBudget(1, 0).consume()).toEqual({ max: 1, remaining: 0 });
  });

  it("formats turn progress without module-specific instructions", () => {
    expect(new TurnBudget(20).toString()).toBe("Turn 1 of 20 (19 more after this one).");
    expect(new TurnBudget(20, 1).toString()).toBe("Turn 20 of 20 (this is your last turn).");
    expect(new TurnBudget(20, 0).toString()).toBe("No turns remain.");
  });

  it("validates to class instances that keep methods and format through the adapter", () => {
    const parsed = field["~standard"].validate({ max: 4, remaining: 2 });
    if (parsed.issues) {
      throw new Error("expected success");
    }
    expect(parsed.value).toBeInstanceOf(TurnBudget);
    expect(parsed.value.consume()).toEqual({ max: 4, remaining: 1 });
    expect(getAdapterContent(parsed.value)).toEqual({
      type: "text",
      text: "Turn 3 of 4 (1 more after this one)."
    });
    const reused = field["~standard"].validate(new TurnBudget(4, 2));
    if (reused.issues) {
      throw new Error("expected success");
    }
    expect(reused.value).toBeInstanceOf(TurnBudget);
    expect(field["~standard"].validate({ max: 0, remaining: 0 }).issues).toBeTruthy();
    expect(field["~standard"].validate({ max: 2, remaining: 3 }).issues).toBeTruthy();
  });
});

describe("class type protocol", () => {
  it("formats constructible instances without prior schema validation", () => {
    expect(isClassType(Image)).toBe(true);
    expect(isClassType(TurnBudget)).toBe(true);
    expect(getClassTypeProtocol(Image)?.format(new Image("https://example.com/a.png"))).toEqual({
      type: "image",
      url: "https://example.com/a.png"
    });
    expect(getAdapterContent(new Image("https://example.com/a.png"))).toEqual({
      type: "image",
      url: "https://example.com/a.png"
    });
    expect(getAdapterContent(new TurnBudget(20, 0))).toEqual({
      type: "text",
      text: "No turns remain."
    });
    expect(getAdapterContent(new Reasoning("think"))).toEqual({
      type: "text",
      text: "think"
    });
  });

  it("still formats class instances when the signature field is any", async () => {
    const signature = Signature.with({
      inputFields: schema.object({
        note: schema.string(),
        media: schema.any(),
        budget: schema.any()
      }),
      outputFields: schema.object({ answer: schema.string() })
    });
    const messages = new ChatAdapter().format(signature, [], {
      note: "look",
      media: new Image("https://example.com/a.png"),
      budget: new TurnBudget(3, 1)
    });
    const user = messages.at(-1);
    expect(user?.role).toBe("user");
    if (user?.role !== "user") {
      throw new Error("expected user message");
    }
    expect(user.images).toEqual(["https://example.com/a.png"]);
    expect(user.content).toContain("[image 1]");
    expect(user.content).toContain("Turn 3 of 3 (this is your last turn).");
  });
});

describe("lmUsage", () => {
  it("normalizes partial usage payloads", () => {
    expect(lmUsage({})).toBeUndefined();
    expect(lmUsage({ inputTokens: 1.9, outputTokens: -2 })).toEqual({
      inputTokens: 1,
      outputTokens: 0,
      totalTokens: 1
    });
    expect(lmUsage({
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 9,
      reasoningTokens: 1,
      cachedInputTokens: 4
    })).toEqual({
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 9,
      reasoningTokens: 1,
      cachedInputTokens: 4
    });
  });
});

describe("endpoint", () => {
  it("joins base urls and rejects invalid bases", () => {
    expect(endpoint("https://api.example.com/v1/", "chat/completions")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
    expect(() => endpoint("https://api.example.com?x=1", "chat")).toThrow(/without a query or fragment/);
    expect(() => endpoint("ftp://api.example.com", "chat")).toThrow(/HTTP\(S\)/);
  });
});
