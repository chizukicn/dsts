import type { Context } from "../primitives/context";
import type { FieldDelta } from "./field-stream";
import { objectValue } from "../adapters/format";
import { parentCall } from "../primitives/callbacks";
import { jsonFieldStream } from "./json-field-stream";

/** Attach tool callbacks that stream selected module fields. */
export function withToolFieldStream(
  context: Context | undefined,
  { toolName, afterFields }: { toolName: string; afterFields: readonly string[] },
): Context | undefined {
  const stream = context?.stream;
  if (!stream) {
    return context;
  }
  const parentId = context[parentCall];
  const predictId = context.predictId;
  const unfinished = new Set(afterFields.filter((field) => stream.fields.includes(field)));
  const deferred = unfinished.size > 0;
  const pending = new Map<string, FieldDelta[]>();
  const live = new Set<string>();

  const tag = (event: FieldDelta): FieldDelta =>
    predictId !== undefined && event.predictId === undefined
      ? { ...event, predictId }
      : event;

  return {
    ...context,
    stream: {
      ...stream,
      async emit(event) {
        await stream.emit(event);
        if (event.end) {
          unfinished.delete(event.field);
        }
      }
    },
    callbacks: [...(context.callbacks ?? []), {
      async onToolStart(event) {
        if (event.parentId !== parentId || event.index !== 0 || event.name !== toolName) {
          return;
        }
        const buffered: FieldDelta[] = [];
        const buffer = unfinished.size > 0;
        if (buffer) {
          pending.set(event.toolCallId, buffered);
        } else if (deferred) {
          live.add(event.toolCallId);
        }
        const consume = jsonFieldStream(stream.fields);
        for await (const chunk of event.input.deltas) {
          for (const delta of consume(chunk)) {
            const tagged = tag(delta);
            if (buffer) {
              buffered.push(tagged);
            } else {
              await stream.emit(tagged);
            }
          }
        }
      },
      async onToolEnd(event) {
        if (!deferred || event.parentId !== parentId || event.name !== toolName) {
          return;
        }
        if (live.delete(event.toolCallId)) {
          return;
        }
        const buffered = pending.get(event.toolCallId) ?? [];
        pending.delete(event.toolCallId);
        if (event.status === "error") {
          return;
        }
        const output = objectValue(event.output);
        for (const field of stream.fields) {
          const value = output[field];
          if (typeof value !== "string") {
            continue;
          }
          const events = buffered.filter((delta) => delta.field === field);
          if (events.map((delta) => delta.delta).join("") === value) {
            for (const delta of events) {
              await stream.emit(delta);
            }
          } else {
            await stream.emit(tag({ type: "field-delta", field, delta: value }));
          }
        }
      }
    }]
  };
}
