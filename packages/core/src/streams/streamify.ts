import type { Context } from "../primitives/context";
import type { Module } from "../primitives/module";
import type { Prediction } from "../primitives/prediction";
import type { FieldDelta, StreamListener, StreamListenerInput } from "./field-stream";
import { listenerFields, matchesStreamListener, toStreamListener } from "./field-stream";

export type StreamEvent<P> = FieldDelta | { readonly type: "prediction"; readonly prediction: P };

/** Output field names from a Prediction (or subclass) return type. */
export type PredictionFieldNames<P> = P extends Prediction<infer V>
  ? Extract<keyof V, string>
  : string;

export interface StreamifyOptions<Known extends string = string> {
  readonly listeners: readonly StreamListenerInput<Known>[];
}

export function streamify<I, P extends Prediction<unknown>>(
  module: Module<I, P>,
  // Infer Known from the module's Prediction, not a free O param (avoids unknown → never).
  // NoInfer: listener names must not reverse-infer P (e.g. ReAct + "nextThought").
  { listeners: rawListeners }: StreamifyOptions<NoInfer<PredictionFieldNames<P>>>,
): (inputs: I, context?: Context) => AsyncGenerator<StreamEvent<P>> {
  const listeners: StreamListener[] = rawListeners.map(toStreamListener);
  const selected = listenerFields(listeners);

  return async function* (inputs, context) {
    const controller = new AbortController();
    const signal = context?.abortSignal
      ? AbortSignal.any([context.abortSignal, controller.signal])
      : controller.signal;
    signal.throwIfAborted();
    const { readable, writable } = new TransformStream<StreamEvent<P>>();
    const writer = writable.getWriter();
    const reader = readable.getReader();
    const abort = () => {
      void writer.abort(signal.reason).catch(() => undefined);
    };
    signal.addEventListener("abort", abort, { once: true });

    const run = async () => {
      try {
        const prediction = await module(inputs, {
          ...context,
          abortSignal: signal,
          stream: {
            fields: selected,
            listeners,
            async emit(event) {
              if (!matchesStreamListener(listeners, event)) {
                return;
              }
              if (!event.end || event.delta) {
                await writer.write(event);
              }
            }
          }
        });
        signal.throwIfAborted();
        await writer.write({ type: "prediction", prediction });
        await writer.close();
      } catch (error) {
        await writer.abort(error).catch(() => undefined);
      }
    };
    void run();

    let finished = false;
    try {
      while (true) {
        const event = await reader.read();
        if (event.done) {
          finished = true;
          return;
        }
        if (event.value.type === "prediction") {
          finished = true;
        }
        yield event.value;
      }
    } finally {
      signal.removeEventListener("abort", abort);
      if (!finished) {
        controller.abort();
      }
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  };
}
