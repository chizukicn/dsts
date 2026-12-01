# dsts

[English](./README.md) | 中文

dsts 是 [DSPy](https://github.com/stanfordnlp/dspy) 编程模型的 TypeScript 实现，用于构建具有类型化输入和输出的 LLM 程序。签名定义任务的输入和输出 schema。像 `Predict` 和 `ReAct` 这样的模块用签名校验输入和模型响应。每次调用都显式传入上下文，其中包含语言模型和适配器、取消信号等可选设置。

> **状态：** 早期 / 实验性（`0.1.0`）。API 可能变更。

## 特性

- **类型推断** —— 根据 schema 推断输入、输出和工具参数的 TypeScript 类型
- **Signature** —— 支持 Zod、Standard Schema、内置 `schema`，或字符串简写
- **模块** —— `Predict`、`ReAct`、`ChainOfThought` 与 `streamify`
- **适配器** —— `JSONAdapter` 与 DSPy 风格的 `ChatAdapter`
- **Provider** —— 基于 Fetch 的 OpenAI 兼容客户端，以及 OpenAI / Anthropic / Vercel AI SDK 桥接
- **工具** —— `defineTool`，参数经 schema 校验，供 ReAct agent 使用
- **可观测性** —— 回调，以及 MLflow / Langfuse / OTLP 导出
- **运行时支持** —— ESM 包、通过 `AbortSignal` 取消调用、流式增量，以及用于实现自定义语言模型的公开接口

## 环境要求

- Node.js **≥ 22.18**
- [pnpm](https://pnpm.io/) **12**（见 `package.json` 中的 `packageManager`）

## 包一览

| 包 | 说明 |
| --- | --- |
| [`@dsts/core`](packages/core) | Signature、模块、适配器、OpenAI 兼容 LM |
| [`@dsts/openai`](packages/openai) | OpenAI Responses API 桥接 |
| [`@dsts/anthropic`](packages/anthropic) | Anthropic Messages API 桥接 |
| [`@dsts/ai-sdk`](packages/ai-sdk) | Vercel AI SDK（V3/V4）桥接 |
| [`@dsts/observability`](packages/observability) | MLflow、Langfuse 与 OTLP 追踪 |

## 快速开始

```sh
pnpm install
pnpm build
```

以下示例使用 `Predict` 调用 OpenAI 兼容端点。

```ts
import { createOpenAICompatible, JSONAdapter, Predict } from "@dsts/core";

const compatible = createOpenAICompatible({
  baseURL: process.env.OPENAI_BASE_URL!,
  apiKey: process.env.OPENAI_API_KEY!,
});
const lm = compatible(process.env.OPENAI_MODEL_NAME!);

const qa = new Predict("question: string -> answer");
const { values } = await qa(
  { question: "What is the capital of France?" },
  { lm, adapter: new JSONAdapter() },
);
console.log(values.answer);
```

要运行调用真实模型的示例，请在 `.env.local` 中设置以下变量。

```env
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_API_KEY=...
OPENAI_MODEL_NAME=anthropic/claude-sonnet-4.5
```

然后用 `tsx` 运行示例：

```sh
pnpm exec tsx --env-file=.env.local examples/qa.ts
pnpm exec tsx --env-file=.env.local examples/react.ts
pnpm exec tsx --env-file=.env.local examples/stream.ts
pnpm exec tsx --env-file=.env.local examples/cli.ts
pnpm exec tsx --env-file=.env.local examples/mlflow-react.ts
```

## Signature

推荐使用 Zod（或任意 [Standard Schema](https://standardschema.dev/) v1 库）。Zod 已是 monorepo 的开发依赖，示例开箱可用。

```ts
import { Signature } from "@dsts/core";
import { z } from "zod";

const qa = Signature.with({
  instructions: "Answer the question concisely.",
  inputFields: z.object({ question: z.string().trim().min(1) }),
  outputFields: z.object({ answer: z.string() }),
});
```

内置 `schema` 可覆盖常见场景，无需 Zod：

```ts
import { schema, Signature } from "@dsts/core";

const signature = Signature.with({
  inputFields: schema.object({ question: schema.string() }),
  outputFields: schema.object({
    answer: schema.string(),
    sources: schema.array(schema.string()),
  }),
});
```

简单字段可用字符串简写（`string` / `number` / `boolean`，以及 `str` / `float` / `bool` 等别名）。字符串可传给 `Signature.with`，也可直接传给 `Predict` / `ReAct` / `ChainOfThought`：

```ts
const signature = Signature.with("question: string -> answer");
const predict = new Predict("question, detailed: boolean -> answer, score: number");
```

`Signature.with({...})` 创建 signature；实例上的 `.with()`、`addInputField()`、`addOutputField()` 返回新副本。特殊字段类型包括 `Image`、`Code` 与 `Reasoning`。

`new Predict(signature)` 会校验输入、经适配器格式化、解析模型输出，并对照输出 schema 校验。在调用的 `Context` 上传入必需的 `lm`，以及可选的 `adapter` / `demos`；嵌套模块会转发该 context。失败时抛出 `SignatureValidationError`。

## 语言模型

工厂函数返回绑定到某个 model ID 的 `LM`。通过调用 `Context`（`{ lm }`）传入，或直接调用 `lm.generate`。

```ts
import { createOpenAICompatible } from "@dsts/core";

const compatible = createOpenAICompatible({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY,
});
const lm = compatible("anthropic/claude-sonnet-4.5", {
  maxTokens: 1024,
  supports: ["streaming", "tools", "vision"],
});
```

调用模块时，必须在 `Context` 中传入 `lm`。`adapter`、`demos`、`modelSettings` 和 `abortSignal` 均为可选项。单次调用的 `modelSettings` 会覆盖工厂默认值。

```ts
await predict(inputs, { lm, modelSettings: { maxTokens: 512 } });
```

`supports()` 报告能力，例如 `"streaming"`、`"tools"`、`"vision"`、`"reasoning"`。支持流式的 LM 实现 `stream(request, context?)`，返回 `text-delta` / `reasoning-delta` / `tool-call-delta` 的异步可迭代序列，并以 `finish` 结束。纯文本 LM 只需实现返回 `{ text }` 的 `generate`。

```ts
for await (const part of lm.stream!({ messages })) {
  if (part.type === "text-delta") {
    process.stdout.write(part.delta);
  }
}
```

### SDK 桥接

`@dsts/openai` 与 `@dsts/anthropic` 会附带官方 SDK —— 安装对应的 dsts 包即可。`@dsts/core` 还自带基于 Fetch 的 OpenAI 兼容客户端，无需额外 SDK。

```ts
// OpenAI Responses API
import { createOpenAI } from "@dsts/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});
const lm = openai("gpt-5");
```

```ts
// Anthropic Messages API
import { createAnthropic } from "@dsts/anthropic";

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});
const lm = anthropic("claude-sonnet-4-5", { maxTokens: 2048 });
```

每个工厂在其模型间共享同一个 SDK client。也可以把已有 client 传给工厂，例如 `createOpenAI(client)("gpt-5")`。

```ts
// Vercel AI SDK
import { createOpenAI } from "@ai-sdk/openai";
import { fromAISdk } from "@dsts/ai-sdk";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const lm = fromAISdk(openai("gpt-5"));
```

## 模块

### Predict

```ts
import { Example, JSONAdapter, Predict } from "@dsts/core";

const qa = new Predict(signature);

const prediction = await qa(
  { question: "What is DSPy?" },
  {
    lm,
    adapter: new JSONAdapter(),
    demos: [new Example({ question: "..." }, { answer: "..." })],
  },
);
```

### ReAct

`ReAct` 运行可调用工具的智能体。模型支持原生工具调用时，适配器会使用该能力，否则通过文本或 JSON 调用工具。保留工具 `submit` 按输出签名校验最终答案。

```ts
import { defineTool, ReAct } from "@dsts/core";
import { z } from "zod";

const lookupCapital = defineTool(
  "lookupCapital",
  {
    description: "Look up the capital of a country.",
    parameters: z.object({ country: z.string() }),
  },
  ({ country }) => (country === "France" ? "Paris" : null),
);

const agent = new ReAct(signature, {
  maxIters: 4,
  tools: [lookupCapital],
});

const result = await agent({ question: "What is the capital of France?" }, { lm });
// result.history — 工具轮次（原生工具，必要时文本回退）
```

### ChainOfThought 与 Reasoning

`ChainOfThought` 会添加 reasoning 字段（默认 `reasoning`），并返回原始输出。当 LM 已配置原生思考（provider 工厂上的 `reasoning` / `thinking`）时，在输出 signature 中放入 `Reasoning`，即可把原生 thinking 映射进 prediction。对该 LM 会始终请求原生 reasoning；signature 决定是否作为输出字段暴露。

```ts
import { ChainOfThought } from "@dsts/core";

const qa = new ChainOfThought(signature);
const { reasoning, answer } = (await qa({ question: "..." }, { lm })).values;
console.log(reasoning.content);
```

### 流式输出

`streamify` 在模型生成时发出字段增量，最后返回经过校验的 `prediction`。搭配 OpenAI 兼容模型和 `JSONAdapter` 时，可对顶层字符串字段进行流式输出。

```ts
import { streamify } from "@dsts/core";

const stream = streamify(qa, { listeners: ["answer"] });

for await (const event of stream({ question: "What is DSPy?" }, { lm })) {
  if (event.type === "field-delta") {
    process.stdout.write(event.delta);
  } else {
    console.log(event.prediction.values);
  }
}
```

## Token 用量

模块调用会把聚合后的 provider 用量挂到 `prediction.lmUsage`。嵌套模块转发同一 `context`，子级 LM 调用会自动汇总。传入共享 tracker 可跨多次顶层调用合计：

```ts
import { createUsageTracker } from "@dsts/core";

const usageTracker = createUsageTracker();
const a = await program(inputs, { lm, usageTracker });
const b = await program(other, { lm, usageTracker });
console.log(a.lmUsage, usageTracker.total());
// 单次 LM 调用 —— 适合看峰值 / 分布
const peak = Math.max(0, ...usageTracker.entries().map((e) => e.usage.totalTokens));
```

## 可观测性

把 `callbacks` 传给 `forward()` 或模块调用。使用 `onModuleStart` / `onModuleEnd`、`onAdapterStart` / `onAdapterEnd`、`onLMStart` / `onLMEnd` 监听调用生命周期。每个 end 事件的 `status` 为 `success` 或 `error`。

在 core 源码中，`adapters/` 从模型回复里提取模拟的工具输入，`primitives/tool/runner.ts` 管理单次工具运行。`streams/` 包含共享 JSON 解析器、LM 流收集器、`streamify`，以及把选定工具结果投影到模块输出字段的回调。Provider 包从 `@dsts/core` 导入 `ToolCallStream`、`requestWithTools` 等辅助函数，把原生工具事件转成共享格式。

当工具名已知时，ReAct 会触发 `onToolStart`。遍历 `event.input.deltas` 可边生成边收参数文本，或 `await event.input.ready` 等待完整解析结果。Start 订阅者可以在模型仍在生成参数时等待输入。`onToolEnd` 使用同一 `toolCallId`，并通过 `status` 报告最终输出或错误。

```ts
import { createMLflowExporter } from "@dsts/observability";

const mlflow = createMLflowExporter({
  trackingUri: "http://localhost:5000",
  experimentId: "1",
});

try {
  await mlflow.with((context) => agent(inputs, { ...context, lm }));
} finally {
  await mlflow.shutdown();
}
```

`createLangfuseExporter` 用法相同。两者都通过 OTLP/HTTP 发送追踪。已有 OpenTelemetry tracer 可用 `createOtelCallback(tracer)` 复用。使用 `capture: true`（或自定义 `capture(event)` 过滤器）记录输入/输出。

## 开发

```sh
pnpm install && pnpm build
```

## 灵感来源

- “DSPy: The framework for programming—not prompting—language models” ([DSPy on GitHub](https://github.com/stanfordnlp/dspy))
- “The pretty much "official" DSPy framework for Typescript” ([Ax on GitHub](https://github.com/ax-llm/ax))

## 许可证

[MIT](./LICENSE)
