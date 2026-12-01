import type { StoredObservability } from "@/lib/config-store";
import { createLangfuseExporter, createMLflowExporter, createTraceExporter, otlpProfile, tracingEndpoint } from "@dsts/observability";

export function getTraceExporter(config: StoredObservability) {
  if (config.backend === "off" || !config.enabled) {
    return undefined;
  }
  const serviceName = "dsts-playground";
  if (config.backend === "mlflow") {
    return createMLflowExporter({ ...config, serviceName });
  }
  if (config.backend === "otlp") {
    return createTraceExporter({
      url: tracingEndpoint(config.baseURL, "v1/traces"),
      profile: otlpProfile,
      serviceName
    });
  }
  return createLangfuseExporter({ ...config, serviceName });
}
