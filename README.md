# dsts

English | [中文](./README.zh-CN.md)

dsts is a TypeScript implementation of the [DSPy](https://github.com/stanfordnlp/dspy) programming model for building LLM programs with typed inputs and outputs. A signature defines a task's input and output schemas. Modules such as `Predict` and `ReAct` use that signature to validate inputs and model responses. Each call takes an explicit context with the language model and optional settings such as an adapter or abort signal.

> **Status:** early / experimental (`0.1.0`). APIs may change.

## Features

- **Schema inference** — infer TypeScript types for inputs, outputs, and tool arguments from their schemas
- **Signatures** — Zod, Standard Schema, built-in `schema`, or string shorthand
- **Modules** — `Predict`, `ReAct`, `ChainOfThought`, and `streamify`
- **Adapters** — `JSONAdapter` and DSPy-style `ChatAdapter`
- **Providers** — OpenAI-compatible Fetch client, plus OpenAI / Anthropic / Vercel AI SDK bridges
- **Tools** — `defineTool` with schema-validated arguments for ReAct agents
- **Observability** — callbacks plus MLflow / Langfuse / OTLP exporters
- **Runtime support** — ESM packages, cancellation with `AbortSignal`, streaming deltas, and a public interface for custom LMs

## Requirements

- Node.js **≥ 22.18**
- [pnpm](https://pnpm.io/) **12** (see `packageManager` in `package.json`)

## Packages

| Package | Description |
| --- | --- |
| [`@dsts/core`](packages/core) | Signatures, modules, adapters, OpenAI-compatible LM |
| [`@dsts/openai`](packages/openai) | OpenAI Responses API bridge |
| [`@dsts/anthropic`](packages/anthropic) | Anthropic Messages API bridge |
| [`@dsts/ai-sdk`](packages/ai-sdk) | Vercel AI SDK (V3/V4) bridge |
| [`@dsts/observability`](packages/observability) | MLflow, Langfuse, and OTLP tracing |

## Quick start

```sh
pnpm install
pnpm build
```

This example uses `Predict` with an OpenAI-compatible endpoint.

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

Set these variables in `.env.local` to run the examples with a live model.

```env
OPENAI_BASE_URL=https://openrouter.ai/api/v1
OPENAI_API_KEY=...
OPENAI_MODEL_NAME=anthropic/claude-sonnet-4.5
```

Then run an example with `tsx`:

```sh
pnpm exec tsx --env-file=.env.local examples/qa.ts
pnpm exec tsx --env-file=.env.local examples/react.ts
pnpm exec tsx --env-file=.env.local examples/stream.ts
pnpm exec tsx --env-file=.env.local examples/cli.ts
pnpm exec tsx --env-file=.env.local examples/mlflow-react.ts
```

## Signatures

Prefer Zod (or any [Standard Schema](https://standardschema.dev/) v1 library). Zod is a monorepo dev dependency and works in the examples out of the box.

```ts
import { Signature } from "@dsts/core";
import { z } from "zod";

const qa = Signature.with({
  instructions: "Answer the question concisely.",
  inputFields: z.object({ question: z.string().trim().min(1) }),
  outputFields: z.object({ answer: z.string() }),
});
```

Built-in `schema` covers common cases without Zod:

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

String shorthand for simple fields (`string` / `number` / `boolean`, plus aliases like `str` / `float` / `bool`). Pass the string to `Signature.with`, or directly to `Predict` / `ReAct` / `ChainOfThought`:

```ts
const signature = Signature.with("question: string -> answer");
const predict = new Predict("question, detailed: boolean -> answer, score: number");
```

`Signature.with({...})` builds a signature; instance `.with()`, `addInputField()`, and `addOutputField()` return new copies. Special field types include `Image`, `Code`, and `Reasoning`.

`new Predict(signature)` validates inputs, formats via the adapter, parses model output, and validates against the output schema. Pass `lm` (required) and optional `adapter` / `demos` on the call `Context`; nested modules forward that context. Failures throw `SignatureValidationError`.

## Language models

Factory helpers return an `LM` bound to a model ID. Pass it via call `Context` (`{ lm }`), or call `lm.generate` directly.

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

Module calls require `lm` in their `Context`. The `adapter`, `demos`, `modelSettings`, and `abortSignal` options are optional. Per-call `modelSettings` override the factory defaults.

```ts
await predict(inputs, { lm, modelSettings: { maxTokens: 512 } });
```

`supports()` reports capabilities such as `"streaming"`, `"tools"`, `"vision"`, and `"reasoning"`. Streaming LMs implement `stream(request, context?)` and return an async iterable of `text-delta` / `reasoning-delta` / `tool-call-delta` parts ending with `finish`. Text-only LMs only need `generate` returning `{ text }`.

```ts
for await (const part of lm.stream!({ messages })) {
  if (part.type === "text-delta") {
    process.stdout.write(part.delta);
  }
}
```

### SDK bridges

`@dsts/openai` and `@dsts/anthropic` bundle their official SDKs — install the dsts package only. `@dsts/core` also ships a Fetch-based OpenAI-compatible client that needs no SDK.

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

Each factory shares one SDK client across its models. You can pass an existing SDK client to the factory, for example `createOpenAI(client)("gpt-5")`.

```ts
// Vercel AI SDK
import { createOpenAI } from "@ai-sdk/openai";
import { fromAISdk } from "@dsts/ai-sdk";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const lm = fromAISdk(openai("gpt-5"));
```

## Modules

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

`ReAct` runs an agent with tools. The adapter uses native tool calling when the model supports it and falls back to text or JSON otherwise. The reserved `submit` tool validates the final answer against the output signature.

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
// result.history — tool turns (native tools with text fallback)
```

### ChainOfThought & Reasoning

`ChainOfThought` adds a reasoning field (default `reasoning`) and returns the original outputs. Put `Reasoning` in the output signature to map native model thinking into the prediction when the LM is configured for it (`reasoning` / `thinking` on the provider factories). Native reasoning is always requested for that LM; the signature controls whether it is exposed as an output field.

```ts
import { ChainOfThought } from "@dsts/core";

const qa = new ChainOfThought(signature);
const { reasoning, answer } = (await qa({ question: "..." }, { lm })).values;
console.log(reasoning.content);
```

### Streaming

`streamify` emits field deltas as they arrive, followed by the validated `prediction`. Field streaming supports top-level string fields with an OpenAI-compatible model and `JSONAdapter`.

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

## Token usage

Module calls attach aggregated provider usage on `prediction.lmUsage`. Nested modules forward the same `context` so child LM calls roll up automatically. Pass a shared tracker to total across multiple top-level calls:

```ts
import { createUsageTracker } from "@dsts/core";

const usageTracker = createUsageTracker();
const a = await program(inputs, { lm, usageTracker });
const b = await program(other, { lm, usageTracker });
console.log(a.lmUsage, usageTracker.total());
// Per LM call — useful for peaks / distributions
const peak = Math.max(0, ...usageTracker.entries().map((e) => e.usage.totalTokens));
```

## Observability

Pass `callbacks` into `forward()` or a module call. Use `onModuleStart` / `onModuleEnd`, `onAdapterStart` / `onAdapterEnd`, and `onLMStart` / `onLMEnd` for call lifecycle events. Each end event has a `status` of `success` or `error`.

In the core source, `adapters/` extracts simulated tool inputs from model replies, and `primitives/tool/runner.ts` manages individual tool runs. `streams/` contains the shared JSON parsers, LM stream collector, `streamify`, and the callback that projects selected tool results onto module output fields. Provider packages import helpers such as `ToolCallStream` and `requestWithTools` from `@dsts/core` to translate native tool events into the shared format.

ReAct calls `onToolStart` when the tool name is known. Iterate over `event.input.deltas` to receive argument text as it arrives, or await `event.input.ready` for the complete parsed arguments. Start subscribers can wait for input while the model continues generating it. `onToolEnd` shares the same `toolCallId` and reports the final output or error through its `status`.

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

`createLangfuseExporter` works the same way. Both send traces over OTLP/HTTP. Reuse an existing OpenTelemetry tracer with `createOtelCallback(tracer)`. Use `capture: true` (or a custom `capture(event)` filter) to record inputs/outputs.

## Development

```sh
pnpm install && pnpm build
```

## Inspiring

- “DSPy: The framework for programming—not prompting—language models” ([DSPy on GitHub](https://github.com/stanfordnlp/dspy))
- “The pretty much "official" DSPy framework for Typescript” ([Ax on GitHub](https://github.com/ax-llm/ax))

## License

[MIT](./LICENSE)
