import type { Callback, ContextScope } from "@dsts/core";
import type { TracingCallbackOptions } from "./callback";
import type { TraceProfile } from "./profile";
import { defineContextScope } from "@dsts/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { createTracingCallback } from "./callback";

export interface TraceExporterOptions extends TracingCallbackOptions {
  readonly serviceName?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface TraceExporter extends ContextScope {
  readonly callback: Callback;
  readonly flush: () => Promise<void>;
  readonly shutdown: () => Promise<void>;
}

export interface CreateTraceExporterOptions extends TraceExporterOptions {
  readonly url: string;
  readonly profile: TraceProfile;
  readonly headers?: Readonly<Record<string, string>>;
}

/** Join a tracing base URL with a relative path. Rejects credentials/query/hash. */
export function tracingEndpoint(baseURL: string, path: string): string {
  const url = new URL(baseURL);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.search || url.hash || url.username || url.password) {
    throw new TypeError("Expected an HTTP(S) tracing base URL without credentials, query, or fragment");
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  return url.href;
}

/**
 * Generic OTLP/HTTP exporter factory. Pass any {@link TraceProfile} to support
 * MLflow, Langfuse, or a custom third-party backend.
 */
export function createTraceExporter({
  url,
  profile,
  headers,
  serviceName = "dsts",
  capture
}: CreateTraceExporterOptions): TraceExporter {
  const otlp = new OTLPTraceExporter({ url, headers: { ...headers } });
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ "service.name": serviceName }),
    spanProcessors: [new BatchSpanProcessor({ exporter: otlp })]
  });
  const callback = createTracingCallback(provider.getTracer("@dsts/observability"), profile, { capture });
  const flush = () => provider.forceFlush();
  return {
    callback,
    flush,
    shutdown: () => provider.shutdown(),
    ...defineContextScope({
      enter: (context) => ({
        ...context,
        callbacks: [...(context?.callbacks ?? []), callback]
      }),
      leave: flush
    })
  };
}
