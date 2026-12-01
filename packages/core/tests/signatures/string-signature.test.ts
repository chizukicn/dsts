import type { InlineInputs, InlineOutputs } from "../../src/signatures/string-signature";
import { describe, expect, expectTypeOf, it } from "vitest";
import { Code } from "../../src/primitives/code";
import { History } from "../../src/primitives/history";
import { Image } from "../../src/primitives/image";
import { ToolCalls, Tools } from "../../src/primitives/tool";
import { parseSignature } from "../../src/signatures/string-signature";

describe("parseSignature", () => {
  it("parses typed input and output fields", () => {
    const signature = parseSignature("question:string, count:number -> answer:str, ok:bool");
    expect(signature.inputFields["~standard"].validate({ question: "hi", count: 2 })).toEqual({
      value: { question: "hi", count: 2 }
    });
    expect(signature.outputFields["~standard"].validate({ answer: "yes", ok: true })).toEqual({
      value: { answer: "yes", ok: true }
    });
  });

  it("defaults untyped fields to string", () => {
    const signature = parseSignature("question -> answer");
    expect(signature.inputFields["~standard"].validate({ question: "q" })).toEqual({
      value: { question: "q" }
    });
    expect(signature.outputFields["~standard"].validate({ answer: 1 })).toEqual({
      issues: [{ path: ["answer"], message: "Expected string" }]
    });
  });

  it("parses builtin prototype field types", () => {
    const signature = parseSignature(
      "prompt:string, photo:Image, past:History, available:Tools -> snippet:Code, calls:ToolCalls",
    );
    const inputs = signature.inputFields["~standard"].validate({
      prompt: "look",
      photo: "https://example.com/a.png",
      past: [{ role: "user", content: "hi" }],
      available: [{ name: "lookup", description: "Find things", parameters: { type: "object" } }]
    });
    if (inputs.issues) {
      throw new Error("expected success");
    }
    expect(inputs.value.photo).toBeInstanceOf(Image);
    expect(inputs.value.past).toBeInstanceOf(History);
    expect(inputs.value.available).toBeInstanceOf(Tools);

    const outputs = signature.outputFields["~standard"].validate({
      snippet: "```ts\nconst x = 1\n```",
      calls: [{ name: "lookup", args: "{}" }]
    });
    if (outputs.issues) {
      throw new Error("expected success");
    }
    expect(outputs.value.snippet).toBeInstanceOf(Code);
    expect(outputs.value.calls).toBeInstanceOf(ToolCalls);
  });

  it("infers builtin prototype field value types", () => {
    type Inputs = InlineInputs<"prompt:string, photo:Image, past:History, available:Tools -> snippet:Code">;
    type Outputs = InlineOutputs<"prompt:string -> snippet:Code, calls:ToolCalls">;
    expectTypeOf<Inputs["photo"]>().toEqualTypeOf<InstanceType<typeof Image>>();
    expectTypeOf<Inputs["past"]>().toEqualTypeOf<InstanceType<typeof History>>();
    expectTypeOf<Inputs["available"]>().toEqualTypeOf<InstanceType<typeof Tools>>();
    expectTypeOf<Outputs["snippet"]>().toEqualTypeOf<InstanceType<typeof Code>>();
    expectTypeOf<Outputs["calls"]>().toEqualTypeOf<InstanceType<typeof ToolCalls>>();
  });

  it("rejects malformed definitions", () => {
    expect(() => parseSignature("question")).toThrow(/Expected a signature/);
    expect(() => parseSignature("question ->")).toThrow(/Expected a signature/);
    expect(() => parseSignature("a:foo -> b")).toThrow(/Unsupported signature type/);
    expect(() => parseSignature("a:image -> b")).toThrow(/Unsupported signature type/);
    expect(() => parseSignature("a, a -> b")).toThrow(/Duplicate signature field/);
    expect(() => parseSignature("1bad -> answer")).toThrow(/Invalid signature field/);
  });
});
