# @dsts/anthropic

English | [中文](./README.zh-CN.md)

Anthropic Messages API adapter for dsts. Creates a bound [`LM`](../core) for `Predict`, `ReAct`, and direct `generate` / `stream` calls. Bundles the official `@anthropic-ai/sdk` — you do not need to install or import it yourself.

## Install

```sh
pnpm add @dsts/anthropic
```

Requires Node.js 22.18+.

## Usage

```ts
import { createAnthropic } from "@dsts/anthropic";

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});
const lm = anthropic("claude-sonnet-4-5", { maxTokens: 2048 });
```

Pass `lm` via call context — `await predict(inputs, { lm })` — or call `lm.generate({ messages })` / `lm.stream({ messages })` directly.

### Options

`createAnthropic(options)` takes Anthropic client options (`apiKey`, `baseURL`, …) and creates a shared client. Select a model with `anthropic(modelId, options?)` and set `supports` and `thinking` there. You can also set a factory default for `maxTokens`.

| Field | Description |
| --- | --- |
| `maxTokens` | Positive integer (default `1024`). Per-call overrides use `Context.modelSettings.maxTokens` |
| `thinking` | Anthropic thinking config (for example `{ type: "adaptive" }`). When set, every call enables thinking and returns it on `LMResponse.reasoning` when present |
| `supports` | Feature list or `LM.supports` callback that replaces the defaults for streaming, tools, and vision |

Notes:

- `temperature` and `topP` are not supported; setting them on the context throws.
- You can still pass an existing client:

```ts
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropic } from "@dsts/anthropic";

const anthropic = createAnthropic(new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }));
const lm = anthropic("claude-sonnet-4-5", { maxTokens: 2048 });
```

The returned LM reports `provider: "anthropic"` and `modelId` equal to the `model` argument.

### Capabilities

By default, `lm.supports()` includes `streaming`, `tools`, and `vision`. For a text-only model, use `anthropic(modelId, { supports: ["streaming", "tools"] })`. The model's `thinking` setting controls both the request and whether `lm.supports()` includes `"reasoning"`, including when you supply `supports`.

Supports:

- Non-streaming and streaming text
- Client-executed tools
- Image inputs (URL or data URL)
- Native thinking blocks when thinking is enabled and the call requests reasoning

## License

[MIT](./LICENSE)
