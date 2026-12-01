import type { CreateTraceExporterOptions, TraceExporter, TraceExporterOptions } from "./exporter";
import { createTraceExporter, tracingEndpoint } from "./exporter";
import { langfuseProfile } from "./profiles/langfuse";

export interface LangfuseOptions extends TraceExporterOptions {
  readonly baseURL: string;
  readonly publicKey: string;
  readonly secretKey: string;
}

function basicAuth(publicKey: string, secretKey: string): string {
  const bytes = new TextEncoder().encode(`${publicKey}:${secretKey}`);
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

export function createLangfuseExporter(options: LangfuseOptions): TraceExporter {
  if (!options.publicKey.trim() || !options.secretKey.trim()) {
    throw new TypeError("Langfuse publicKey and secretKey must not be empty");
  }
  const { baseURL, publicKey, secretKey, headers, ...rest } = options;
  return createTraceExporter({
    ...rest,
    url: tracingEndpoint(baseURL, "api/public/otel/v1/traces"),
    profile: langfuseProfile,
    headers: {
      ...headers,
      "authorization": `Basic ${basicAuth(publicKey, secretKey)}`,
      "x-langfuse-ingestion-version": "4"
    }
  } satisfies CreateTraceExporterOptions);
}
