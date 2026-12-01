import type { CallEnd, CallStart } from "../../src/primitives/callbacks";
import { describe, expect, it, vi } from "vitest";
import { withCallbacks } from "../../src/primitives/callbacks";
import { startToolRun } from "../../src/primitives/tool";

describe("withCallbacks", () => {
  it("runs without callbacks", async () => {
    await expect(withCallbacks(undefined, { kind: "module", name: "X" }, async () => 1)).resolves.toBe(1);
  });

  it("notifies kind-specific start and end hooks with nested parent ids", async () => {
    const events: string[] = [];
    const start = (event: CallStart) => {
      events.push(["start", event.name, event.parentId ?? "-"].join(":"));
    };
    const end = (event: CallEnd) => {
      events.push(["end", event.name, event.status === "success" ? String(event.output) : "error"].join(":"));
    };
    const callback = { onModuleStart: start, onModuleEnd: end, onLMStart: start, onLMEnd: end };

    const result = await withCallbacks({ callbacks: [callback] }, { kind: "module", name: "outer" }, async (options) =>
      withCallbacks(options, { kind: "lm", name: "inner", model: "m" }, async () => "ok"));

    expect(result).toBe("ok");
    expect(events[0]).toBe("start:outer:-");
    expect(events[1]).toMatch(/^start:inner:call-/);
    expect(events[2]).toBe("end:inner:ok");
    expect(events[3]).toBe("end:outer:ok");
  });

  it("reports an error to the end hook and rethrows", async () => {
    const onAdapterEnd = vi.fn();
    await expect(withCallbacks(
      { callbacks: [{ onAdapterEnd }] },
      { kind: "adapter", name: "fail" },
      async () => {
        throw new Error("nope");
      },
    )).rejects.toThrow("nope");
    expect(onAdapterEnd).toHaveBeenCalledOnce();
    expect(onAdapterEnd).toHaveBeenCalledWith(expect.objectContaining({
      name: "fail",
      status: "error",
      error: expect.objectContaining({ message: "nope" })
    }));
  });
});

describe("tool callbacks", () => {
  it("rejects the input stream and ends once when the model interrupts an input", async () => {
    const onToolEnd = vi.fn();
    const inputRejected = vi.fn();
    const deltasRejected = vi.fn();
    const interrupted = new Error("interrupted");
    const run = startToolRun({
      callbacks: [{
        async onToolStart({ input }) {
          await input.ready.catch(inputRejected);
          await input.deltas[Symbol.asyncIterator]().next().catch(deltasRejected);
        },
        onToolEnd
      }]
    }, "edit", "call-test");
    run.push("{");
    await run.fail(interrupted);
    expect(inputRejected).toHaveBeenCalledWith(interrupted);
    expect(deltasRejected).toHaveBeenCalledWith(interrupted);
    expect(onToolEnd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "error",
      error: interrupted,
      toolCallId: "call-test",
      input: undefined
    }));
  });
});
