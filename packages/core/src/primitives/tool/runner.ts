import type { ToolEnd, ToolInput, ToolStart } from "../callbacks";
import type { Context } from "../context";
import type { ToolDefinition } from "./tool-calling";
import { generateCallId } from "../../utils/id";
import { notifyCallbacks, parentCall } from "../callbacks";

export const toolRuns = Symbol("dsts.toolRuns");

export type StartToolRun = (name: string, definition: ToolDefinition | undefined, index: number) => ToolRun;

export interface ToolRun {
  readonly toolCallId: string;
  readonly ready: Promise<ToolInput>;
  push: (delta: string) => void;
  collectInput: (text: string) => void;
  fail: (error: unknown) => Promise<void>;
  execute: <T>(input: ToolInput, run: (context?: Context) => T | PromiseLike<T>) => Promise<T>;
}

async function* readDeltas(stream: ReadableStream<string>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        return;
      }
      yield next.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function startToolRun(context: Context | undefined, name: string, toolCallId: string, definition?: ToolDefinition, index?: number): ToolRun {
  const event = {
    kind: "tool",
    name,
    toolCallId,
    index,
    id: generateCallId(),
    parentId: context?.[parentCall],
    startedAt: Date.now(),
    ...(definition && { meta: { tool: { name: definition.name, description: definition.description, parameters: definition.parameters } } })
  } as const satisfies Omit<ToolStart, "input">;
  const listeners = new Set<ReadableStreamDefaultController<string>>();
  let resolve!: (input: ToolInput) => void;
  let reject!: (error: unknown) => void;
  const ready = new Promise<ToolInput>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  void ready.catch(() => undefined);
  let collected = false;
  let parsedInput: ToolInput | undefined;

  function rejectInput(error: unknown) {
    collected = true;
    reject(error);
    for (const listener of listeners) {
      listener.error(error);
    }
    listeners.clear();
  }

  // Start callbacks may wait for input. Keep their work concurrent with the model stream.
  const started = notifyCallbacks(context, (callback) => {
    if (!callback.onToolStart) {
      return;
    }
    let controller: ReadableStreamDefaultController<string>;
    const stream = new ReadableStream<string>({
      start(next) {
        controller = next;
        listeners.add(next);
      },
      cancel() {
        listeners.delete(controller);
      }
    });
    return callback.onToolStart({ ...event, input: { deltas: readDeltas(stream), ready } });
  });

  async function end(outcome: { status: "success"; output: unknown } | { status: "error"; error: unknown }, input?: ToolInput) {
    const completed: ToolEnd = { ...event, ...outcome, input, endedAt: Date.now() };
    await started;
    await notifyCallbacks(context, (callback) => callback.onToolEnd?.(completed));
  }

  return {
    toolCallId,
    ready,
    push(delta) {
      for (const listener of listeners) {
        listener.enqueue(delta);
      }
    },
    collectInput(text) {
      if (collected) {
        return;
      }
      try {
        const input: unknown = JSON.parse(text);
        if (!input || typeof input !== "object" || Array.isArray(input)) {
          throw new TypeError("Expected tool arguments to be an object");
        }
        parsedInput = input as ToolInput;
      } catch (error) {
        rejectInput(error);
        return;
      }
      collected = true;
      for (const listener of listeners) {
        listener.close();
      }
      listeners.clear();
      resolve(parsedInput);
    },
    async fail(error) {
      if (!collected) {
        rejectInput(error);
      }
      await end({ status: "error", error }, parsedInput);
    },
    async execute(input, run) {
      let output;
      try {
        output = await run(context?.callbacks?.length ? { ...context, [parentCall]: event.id } : context);
      } catch (error) {
        await end({ status: "error", error }, input);
        throw error;
      }
      await end({ status: "success", output: output ?? null }, input);
      return output;
    }
  };
}
