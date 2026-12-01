# @dsts/observability

[English](./README.md) | 中文

[dsts](../core) 的追踪导出：MLflow、Langfuse，以及通用 OTLP/HTTP。建立在 dsts `Callback` 与 OpenTelemetry 之上。

## 安装

```sh
pnpm add @dsts/observability
```

需要 Node.js 22.18+。依赖 `@dsts/core`。

## 用法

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

### 已有 OpenTelemetry tracer

```ts
import { createOtelCallback } from "@dsts/observability";

const callback = createOtelCallback(tracer, { capture: true });
await module(inputs, { lm, callbacks: [callback] });
```

### 自定义 OTLP 端点

```ts
import { createTraceExporter, otlpProfile, tracingEndpoint } from "@dsts/observability";

const exporter = createTraceExporter({
  url: tracingEndpoint("http://localhost:4318", "v1/traces"),
  profile: otlpProfile,
  serviceName: "my-app",
});
```

`capture: true`（或自定义 `capture(event)` 过滤器）会把输入/输出记到 span 上。Exporter 实现 `ContextScope.with`，以及 `flush` / `shutdown`。

## 许可证

[MIT](./LICENSE)
