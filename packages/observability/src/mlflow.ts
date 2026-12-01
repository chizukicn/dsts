import type { CreateTraceExporterOptions, TraceExporter, TraceExporterOptions } from "./exporter";
import { createTraceExporter, tracingEndpoint } from "./exporter";
import { mlflowProfile } from "./profiles/mlflow";

export interface MLflowOptions extends TraceExporterOptions {
  readonly trackingUri: string;
  readonly experimentId: string;
}

export function createMLflowExporter(options: MLflowOptions): TraceExporter {
  if (!options.experimentId.trim()) {
    throw new TypeError("MLflow experimentId must not be empty");
  }
  const { trackingUri, experimentId, headers, capture, ...rest } = options;
  return createTraceExporter({
    ...rest,
    url: tracingEndpoint(trackingUri, "v1/traces"),
    profile: mlflowProfile,
    headers: {
      ...headers,
      "x-mlflow-experiment-id": experimentId
    },
    capture: capture ?? true
  } satisfies CreateTraceExporterOptions);
}
