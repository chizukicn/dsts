# @dsts/core

English | [中文](./README.zh-CN.md)

Core package for [dsts](https://github.com/chizukicn/dsts): signatures, modules, adapters, tools, streaming, evaluation, and an OpenAI-compatible Fetch LM client.

## Install

```sh
pnpm add @dsts/core
```

Requires Node.js 22.18+.

## Quick start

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

Pass runtime knobs on call `Context`: `lm` (required for modules), plus optional `adapter`, `demos`, `modelSettings`, `abortSignal`, `callbacks`, and `usageTracker`.

## What’s included

| Area | Highlights |
| --- | --- |
| Signatures | Zod / Standard Schema / built-in `schema` / string shorthand |
| Modules | `Predict`, `ReAct`, `ChainOfThought`, `defineModule`, `streamify` |
| Adapters | `JSONAdapter`, `ChatAdapter` |
| Types | `Image`, `Code`, `Reasoning`, `History`, `Tools`, `ToolCalls`, … |
| LM | `createOpenAICompatible`, `LM` protocol |
| Evaluate | `Evaluate`, `exactMatch` |
| Observability hooks | `Callback` lifecycle events |

Provider SDK bridges live in `@dsts/openai`, `@dsts/anthropic`, and `@dsts/ai-sdk`. Tracing exporters live in `@dsts/observability`.

## License

[MIT](./LICENSE)
