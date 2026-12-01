# @dsts/ai-sdk

English | [中文](./README.zh-CN.md)

Bridge from Vercel AI SDK language models into a dsts [`LM`](../core). Unlike `@dsts/openai` / `@dsts/anthropic`, this package adapts an **already constructed** `LanguageModelV3` or `LanguageModelV4` instance.

## Install

```sh
pnpm add @dsts/ai-sdk @ai-sdk/provider
```

Also install the AI SDK provider you use (for example `@ai-sdk/openai`). Peer dependency: `@ai-sdk/provider` ^4.0.0. Requires Node.js 22.18+.

## Usage

```ts
import { createOpenAI } from "@ai-sdk/openai";
import { fromAISdk } from "@dsts/ai-sdk";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const lm = fromAISdk(openai("gpt-5"), {
  maxTokens: 1024,
  supports: ["streaming", "tools", "vision", "reasoning"],
});
```

Pass `lm` via call context — `await predict(inputs, { lm })` — or call `lm.generate({ messages })` / `lm.stream({ messages })` directly.

### Why `fromAISdk`?

`createOpenAI` and `createAnthropic` from the dsts provider packages create callable factories that share an SDK client across models. `fromAISdk` wraps a finished AI SDK model object, so the name follows the adapter (`from*`) pattern.

### Options

`fromAISdk(model, options?)` takes:

| Argument | Description |
| --- | --- |
| `model` | `LanguageModelV3` or `LanguageModelV4` |
| `options.supports` | Feature list or `LM.supports` callback. Defaults to `["streaming", "tools", "vision"]`. A supplied list or callback replaces the defaults. |
| `options.providerOptions` | Forwarded to AI SDK `doGenerate` / `doStream` |
| `options.maxTokens`, `temperature`, `topP` | Shared defaults; overridable per call via `Context.modelSettings` |

The returned LM copies `modelId` and `provider` from the AI SDK model.

### Capabilities

`lm.supports()` advertises capabilities to dsts adapters. Use `providerOptions` to configure provider-specific reasoning settings. The bridge returns reasoning parts whenever the model emits them.

Supports:

- Non-streaming and streaming text
- Client-executed tools (provider-executed tool calls are ignored)
- Image inputs via data URLs
- Reasoning text parts when enabled

## License

[MIT](./LICENSE)
