# @dsts/observability

English | [中文](./README.zh-CN.md)

Tracing exporters for [dsts](../core): MLflow, Langfuse, and generic OTLP/HTTP. Builds on dsts `Callback` + OpenTelemetry.

## Install

```sh
pnpm add @dsts/observability
```

Requires Node.js 22.18+. Depends on `@dsts/core`.

## Usage

### MLflow

```ts
import { createMLflowExporter } from "@dsts/observability";

const mlflow = createMLflowExporter({
  trackingUri: "http://localhost:5000",
  experimentId: "1",
  capture: true,
});

try {
  await mlflow.with((context) => agent(inputs, { ...context, lm }));
} finally {
  await mlflow.shutdown();
}
```

### Langfuse

```ts
import { createLangfuseExporter } from "@dsts/observability";

const langfuse = createLangfuseExporter({
  baseURL: "https://cloud.langfuse.com",
  publicKey: process.env.LANGFUSE_PUBLIC_KEY!,
  secretKey: process.env.LANGFUSE_SECRET_KEY!,
});

await langfuse.with((context) => agent(inputs, { ...context, lm }));
await langfuse.shutdown();
```

### Existing OpenTelemetry tracer

```ts
import { createOtelCallback } from "@dsts/observability";

const callback = createOtelCallback(tracer, { capture: true });
await module(inputs, { lm, callbacks: [callback] });
```

### Custom OTLP endpoint

```ts
import { createTraceExporter, otlpProfile, tracingEndpoint } from "@dsts/observability";

const exporter = createTraceExporter({
  url: tracingEndpoint("http://localhost:4318", "v1/traces"),
  profile: otlpProfile,
  serviceName: "my-app",
});
```

`capture: true` (or a custom `capture(event)` filter) records inputs/outputs on spans. Exporters implement `ContextScope.with`, plus `flush` / `shutdown`.

## License

[MIT](./LICENSE)
