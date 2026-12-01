# @dsts/openai

[English](./README.md) | 中文

dsts 的 OpenAI Responses API 适配器。创建绑定好的 [`LM`](../core)，供 `Predict`、`ReAct` 以及直接的 `generate` / `stream` 使用。内置官方 `openai` SDK —— 无需自行安装或导入。

## 安装

```sh
pnpm add @dsts/openai
```

需要 Node.js 22.18+。

## 用法

```ts
import { createOpenAI } from "@dsts/openai";

const openai = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});
const lm = openai("gpt-5", { maxTokens: 1024 });
```

通过调用 context 传入 `lm` —— `await predict(inputs, { lm })` —— 或直接调用 `lm.generate({ messages })` / `lm.stream({ messages })`。

### 选项

`createOpenAI(options)` 接收 OpenAI client 选项（`apiKey`、`baseURL`、`organization` 等）并创建共享 client。用 `openai(modelId, options?)` 选择模型，并在此设置 `supports` 与 `reasoning`。也可设置工厂默认的 `maxTokens`、`temperature`、`topP`。

| 字段 | 说明 |
| --- | --- |
| `maxTokens`、`temperature`、`topP` | 共享 `ModelSettings`；可通过 `Context.modelSettings` 按次覆盖 |
| `reasoning` | `true` 或 Responses 的 `reasoning` 配置。设置后每次调用都会请求原生 reasoning，并在有结果时填入 `LMResponse.reasoning` |
| `supports` | 功能列表或 `LM.supports` 回调，用于替换流式、工具、视觉等默认能力 |

也可以传入已有 client（用于 mock 或共享 SDK 实例）：

```ts
import { createOpenAI } from "@dsts/openai";
import OpenAI from "openai";

const openai = createOpenAI(new OpenAI({ apiKey: process.env.OPENAI_API_KEY }));
const lm = openai("gpt-5", { maxTokens: 1024 });
```

返回的 LM 的 `provider` 为 `"openai"`，`modelId` 等于传入的 `model`。

### 能力

默认情况下，`lm.supports()` 包含 `streaming`、`tools`、`vision`。纯文本模型可用 `openai(modelId, { supports: ["streaming", "tools"] })`。模型的 `reasoning` 设置会同时影响请求，以及 `lm.supports()` 是否包含 `"reasoning"`（即使你自定义了 `supports`）。

支持：

- 非流式与流式文本
- 客户端执行的 function tools
- 图片输入
- 启用 `reasoning` 且调用请求 reasoning 时的 reasoning summaries

## 许可证

[MIT](./LICENSE)
