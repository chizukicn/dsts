# @dsts/ai-sdk

[English](./README.md) | 中文

把 Vercel AI SDK 的语言模型桥接到 dsts [`LM`](../core)。与 `@dsts/openai` / `@dsts/anthropic` 不同，本包适配的是**已经构造好的** `LanguageModelV3` 或 `LanguageModelV4` 实例。

## 安装

```sh
pnpm add @dsts/ai-sdk @ai-sdk/provider
```

同时安装你使用的 AI SDK provider（例如 `@ai-sdk/openai`）。Peer 依赖：`@ai-sdk/provider` ^4.0.0。需要 Node.js 22.18+。

## 用法

```ts
import { createOpenAI } from "@ai-sdk/openai";
import { fromAISdk } from "@dsts/ai-sdk";

const openai = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
const lm = fromAISdk(openai("gpt-5"), {
  maxTokens: 1024,
  supports: ["streaming", "tools", "vision", "reasoning"],
});
```

通过调用 context 传入 `lm` —— `await predict(inputs, { lm })` —— 或直接调用 `lm.generate({ messages })` / `lm.stream({ messages })`。

### 为什么叫 `fromAISdk`？

dsts provider 包里的 `createOpenAI` / `createAnthropic` 会创建可调用的工厂，并在多个模型间共享 SDK client。`fromAISdk` 包装的是已经建好的 AI SDK model 对象，因此采用适配器常见的 `from*` 命名。

### 选项

`fromAISdk(model, options?)` 参数：

| 参数 | 说明 |
| --- | --- |
| `model` | `LanguageModelV3` 或 `LanguageModelV4` |
| `options.supports` | 功能列表或 `LM.supports` 回调。默认 `["streaming", "tools", "vision"]`。传入列表或回调会替换默认值。 |
| `options.providerOptions` | 转发给 AI SDK 的 `doGenerate` / `doStream` |
| `options.maxTokens`、`temperature`、`topP` | 共享默认值；可通过 `Context.modelSettings` 按次覆盖 |

返回的 LM 会从 AI SDK model 复制 `modelId` 与 `provider`。

### 能力

`lm.supports()` 向 dsts 适配器声明能力。用 `providerOptions` 配置 provider 特有的 reasoning 设置。只要模型发出 reasoning 部分，桥接就会返回。

支持：

- 非流式与流式文本
- 客户端执行的工具（忽略 provider 侧执行的 tool calls）
- 通过 data URL 的图片输入
- 启用时的 reasoning 文本部分

## 许可证

[MIT](./LICENSE)
