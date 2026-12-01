# @dsts/openai

English | [中文](./README.zh-CN.md)

OpenAI Responses API adapter for dsts. Creates a bound [`LM`](../core) for `Predict`, `ReAct`, and direct `generate` / `stream` calls. Bundles the official `openai` SDK — you do not need to install or import it yourself.

## Install

```sh
pnpm add @dsts/openai
```

Requires Node.js 22.18+.

## Usage

```ts
import { createOpenAI } from "@dsts/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});
const lm = openai("gpt-5", { maxTokens: 1024 });
```

Pass `lm` via call context — `await predict(inputs, { lm })` — or call `lm.generate({ messages })` / `lm.stream({ messages })` directly.

### Options

`createOpenAI(options)` takes OpenAI client options (`apiKey`, `baseURL`, `organization`, …) and creates a shared client. Select a model with `openai(modelId, options?)` and set `supports` and `reasoning` there. You can also set factory defaults for `maxTokens`, `temperature`, and `topP`.

| Field | Description |
| --- | --- |
| `maxTokens`, `temperature`, `topP` | Shared `ModelSettings`; overridable per call via `Context.modelSettings` |
| `reasoning` | `true` or a Responses `reasoning` config. When set, every call requests native reasoning and returns it on `LMResponse.reasoning` when present |
| `supports` | Feature list or `LM.supports` callback that replaces the defaults for streaming, tools, and vision |

You can still pass an existing client (for mocks or a shared SDK instance):

```ts
import { createOpenAI } from "@dsts/openai";
import OpenAI from "openai";

const openai = createOpenAI(new OpenAI({ apiKey: process.env.OPENAI_API_KEY }));
const lm = openai("gpt-5", { maxTokens: 1024 });
```

The returned LM reports `provider: "openai"` and `modelId` equal to the `model` argument.

### Capabilities

By default, `lm.supports()` includes `streaming`, `tools`, and `vision`. For a text-only model, use `openai(modelId, { supports: ["streaming", "tools"] })`. The model's `reasoning` setting controls both the request and whether `lm.supports()` includes `"reasoning"`, including when you supply `supports`.

Supports:

- Non-streaming and streaming text
- Client-executed function tools
- Image inputs
- Reasoning summaries when `reasoning` is enabled and the call requests reasoning

## License

[MIT](./LICENSE)
