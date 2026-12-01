import type { Callback, CallEnd, CallStart } from "@dsts/core";
import type { Span, Tracer } from "@opentelemetry/api";
import type { TraceProfile } from "./profile";
import { ROOT_CONTEXT, SpanStatusCode, trace } from "@opentelemetry/api";
import { captureCall } from "./capture";
import { encodeAttribute, lmOutputUsage, usageAttributes } from "./profile";
import { otlpProfile } from "./profiles/otlp";

export interface TracingCallbackOptions {
  readonly capture?: boolean | ((event: CallEnd) => { readonly input?: unknown; readonly output?: unknown } | undefined);
}

/** Create a DSTS callback that records spans with the given profile. */
export function createTracingCallback(
  tracer: Tracer,
  profile: TraceProfile,
  { capture }: TracingCallbackOptions = {},
): Callback {
  const spans = new Map<string, Span>();
  const shouldCapture = capture ?? profile.defaultCapture ?? false;

  function applyPayload(span: Span, payload: { readonly input?: unknown; readonly output?: unknown } | undefined): void {
    if (!payload) {
      return;
    }
    for (const [key, value] of [[profile.inputKey, payload.input], [profile.outputKey, payload.output]] as const) {
      if (value !== undefined) {
        const json = JSON.stringify(value);
        if (json !== undefined) {
          span.setAttribute(key, json);
        }
      }
    }
  }

  function end(event: CallEnd): void {
    const span = spans.get(event.id);
    if (!span) {
      return;
    }
    spans.delete(event.id);
    try {
      if (event.status === "error") {
        const message = event.error instanceof Error ? event.error.message : undefined;
        span.setStatus({ code: SpanStatusCode.ERROR, message });
        span.setAttribute("error.type", event.error instanceof Error ? event.error.name : typeof event.error);
        if (message) {
          span.setAttribute("error.message", message);
        }
      } else {
        span.setStatus({ code: SpanStatusCode.OK });
      }
      const payload = shouldCapture === true
        ? captureCall(event)
        : typeof shouldCapture === "function"
          ? shouldCapture(event)
          : undefined;
      applyPayload(span, payload);
      const usage = event.status === "success" ? lmOutputUsage(event) : undefined;
      if (usage) {
        for (const [key, value] of Object.entries(usageAttributes(usage))) {
          if (value !== undefined) {
            span.setAttribute(key, encodeAttribute(value));
          }
        }
      }
    } finally {
      span.end(event.endedAt);
    }
  }

  function start(event: CallStart) {
    const parent = event.parentId ? spans.get(event.parentId) : undefined;
    const context = parent ? trace.setSpan(ROOT_CONTEXT, parent) : ROOT_CONTEXT;
    const span = tracer.startSpan(profile.spanName(event), { startTime: event.startedAt }, context);
    spans.set(event.id, span);

    for (const [key, value] of Object.entries(profile.attributes(event))) {
      if (value !== undefined) {
        span.setAttribute(key, encodeAttribute(value));
      }
    }

    if (profile.captureInputsOnStart && shouldCapture === true && event.input !== undefined) {
      applyPayload(span, { input: captureCall(event).input });
    }
  }

  return {
    onModuleStart: start,
    onModuleEnd: end,
    onAdapterStart: start,
    onAdapterEnd: end,
    onLMStart: start,
    onLMEnd: end,
    onToolStart(event) {
      start({ ...event, input: undefined });
    },
    onToolEnd: end
  };
}

/** Convenience wrapper using {@link otlpProfile}. */
export function createOtelCallback(tracer: Tracer, options?: TracingCallbackOptions): Callback {
  return createTracingCallback(tracer, otlpProfile, options);
}
