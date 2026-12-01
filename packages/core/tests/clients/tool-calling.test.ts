import { describe, expect, it } from "vitest";
import { parseToolInput, ToolCallStream } from "../../src/clients/provider-utils";
import { defineTool, isUnsupportedToolRequest, promptToolParameters, UnsupportedToolCallingError } from "../../src/primitives/tool";
import { schema } from "../../src/signatures/schema";

describe("isUnsupportedToolRequest", () => {
  it("detects unsupported tool-calling responses", () => {
    expect(isUnsupportedToolRequest(400, "tool_use_not_supported", "")).toBe(true);
    expect(isUnsupportedToolRequest(422, "tools_not_supported", "")).toBe(true);
    expect(isUnsupportedToolRequest(400, undefined, "Model does not support tool calling")).toBe(true);
    expect(isUnsupportedToolRequest(500, "tool_use_not_supported", "")).toBe(false);
    expect(isUnsupportedToolRequest(400, undefined, "bad request")).toBe(false);
  });
});

describe("unsupportedToolCallingError", () => {
  it("exposes a stable name and message", () => {
    const error = new UnsupportedToolCallingError();
    expect(error.name).toBe("UnsupportedToolCallingError");
    expect(error.message).toMatch(/does not support native tool calling/);
  });
});

describe("parseToolInput", () => {
  it("parses object JSON and falls back to an empty object", () => {
    expect(parseToolInput("{\"city\":\"Paris\"}")).toEqual({ city: "Paris" });
    expect(parseToolInput("[1]")).toEqual({});
    expect(parseToolInput("not-json")).toEqual({});
  });
});

describe("toolCallStream", () => {
  it("accumulates start/delta/complete events", () => {
    const stream = new ToolCallStream();
    expect(stream.push({ type: "start", id: "1", name: "search" })).toEqual({
      type: "tool-call-delta",
      index: 0,
      call: { id: "1", name: "search", args: "" },
      inputEvent: { type: "tool-input-start", toolCallId: "1", toolName: "search" }
    });
    expect(stream.push({ type: "delta", id: "1", delta: "{\"q\":" })).toMatchObject({
      call: { args: "{\"q\":" },
      inputEvent: { type: "tool-input-delta", toolCallId: "1", delta: "{\"q\":" }
    });
    expect(stream.push({
      type: "complete",
      call: { id: "1", name: "search", args: "{\"q\":1}" }
    }).call.args).toBe("{\"q\":1}");
    expect(stream.finish()).toEqual([{ id: "1", name: "search", args: "{\"q\":1}" }]);
  });

  it("rejects deltas before start and incomplete finishes", () => {
    const stream = new ToolCallStream();
    expect(() => stream.push({ type: "delta", id: "missing", delta: "{" })).toThrow(
      /before the tool call/,
    );
    stream.push({ type: "start", id: "1", name: "search" });
    expect(() => stream.finish()).toThrow(/before the tool call completed/);
  });
});

describe("defineTool", () => {
  it("validates arguments and executes the handler", async () => {
    const tool = defineTool({
      name: "add",
      description: "Add two numbers",
      parameters: schema.object({ a: schema.number(), b: schema.number() }),
      execute: ({ a, b }) => a + b
    });

    expect(tool.parameters).toMatchObject({ type: "object" });
    expect(tool.parameters).not.toHaveProperty("$schema");
    await expect(tool.execute({ a: 1, b: 2 })).resolves.toBe(3);
    await expect(tool.execute({ a: "1", b: 2 })).rejects.toThrow(/Invalid arguments/);
  });

  it("supports the name/options/handler overload", async () => {
    const tool = defineTool(
      "echo",
      {
        description: "Echo text",
        parameters: schema.object({ text: schema.string() })
      },
      ({ text }) => text,
    );
    await expect(tool.execute({ text: "hi" })).resolves.toBe("hi");
  });

  it("requires an object parameter schema", () => {
    expect(() => defineTool({
      name: "bad",
      description: "bad",
      // @ts-expect-error tools require an object parameter schema
      parameters: schema.string(),
      execute: () => undefined
    })).toThrow(/object parameter schema/);
  });
});

describe("promptToolParameters", () => {
  it("strips $schema", () => {
    expect(promptToolParameters({ $schema: "https://json-schema.org", type: "object" })).toEqual({
      type: "object"
    });
  });
});
