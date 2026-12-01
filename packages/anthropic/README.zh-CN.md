# @dsts/anthropic

[English](./README.md) | 中文

dsts 的 Anthropic Messages API 适配器。创建绑定好的 [`LM`](../core)，供 `Predict`、`ReAct` 以及直接的 `generate` / `stream` 使用。内置官方 `@anthropic-ai/sdk` —— 无需自行安装或导入。

## 安装

```sh
pnpm add @dsts/anthropic
```

需要 Node.js 22.18+。

## 用法

```ts
import { createAnthropic } from "@dsts/anthropic";

const anthropic = createAnthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});
const lm = anthropic("claude-sonnet-4-5", { maxTokens: 2048 });
```

通过调用 context 传入 `lm` —— `await predict(inputs, { lm })` —— 或直接调用 `lm.generate({ messages })` / `lm.stream({ messages })`。

### 选项

`createAnthropic(options)` 接收 Anthropic client 选项（`apiKey`、`baseURL` 等）并创建共享 client。用 `anthropic(modelId, options?)` 选择模型，并在此设置 `supports` 与 `thinking`。也可设置工厂默认的 `maxTokens`。

| 字段 | 说明 |
| --- | --- |
| `maxTokens` | 正整数（默认 `1024`）。按次覆盖使用 `Context.modelSettings.maxTokens` |
| `thinking` | Anthropic thinking 配置（例如 `{ type: "adaptive" }`）。设置后每次调用都会启用 thinking，并在有结果时填入 `LMResponse.reasoning` |
| `supports` | 功能列表或 `LM.supports` 回调，用于替换流式、工具、视觉等默认能力 |

注意：

- 不支持 `temperature` 与 `topP`；在 context 上设置会抛错。
- 也可以传入已有 client：

```ts
import Anthropic from "@anthropic-ai/sdk";
import { createAnthropic } from "@dsts/anthropic";

const anthropic = createAnthropic(new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }));
const lm = anthropic("claude-sonnet-4-5", { maxTokens: 2048 });
```

返回的 LM 的 `provider` 为 `"anthropic"`，`modelId` 等于传入的 `model`。

### 能力

默认情况下，`lm.supports()` 包含 `streaming`、`tools`、`vision`。纯文本模型可用 `anthropic(modelId, { supports: ["streaming", "tools"] })`。模型的 `thinking` 设置会同时影响请求，以及 `lm.supports()` 是否包含 `"reasoning"`（即使你自定义了 `supports`）。

支持：

- 非流式与流式文本
- 客户端执行的工具
- 图片输入（URL 或 data URL）
- 启用 thinking 且调用请求 reasoning 时的原生 thinking blocks

## 许可证

[MIT](./LICENSE)
