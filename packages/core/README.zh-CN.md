# @dsts/core

[English](./README.md) | 中文

[dsts](https://github.com/chizukicn/dsts) 的核心包：Signature、模块、适配器、工具、流式输出、评测，以及基于 Fetch 的 OpenAI 兼容 LM 客户端。

## 安装

```sh
pnpm add @dsts/core
```

需要 Node.js 22.18+。

## 快速开始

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

运行时参数通过调用 `Context` 传入：模块需要 `lm`；可选 `adapter`、`demos`、`modelSettings`、`abortSignal`、`callbacks`、`usageTracker`。

## 包含内容

| 区域 | 要点 |
| --- | --- |
| Signature | Zod / Standard Schema / 内置 `schema` / 字符串简写 |
| 模块 | `Predict`、`ReAct`、`ChainOfThought`、`defineModule`、`streamify` |
| 适配器 | `JSONAdapter`、`ChatAdapter` |
| 类型 | `Image`、`Code`、`Reasoning`、`History`、`Tools`、`ToolCalls` 等 |
| LM | `createOpenAICompatible`、`LM` 协议 |
| 评测 | `Evaluate`、`exactMatch` |
| 可观测钩子 | `Callback` 生命周期事件 |

Provider SDK 桥接见 `@dsts/openai`、`@dsts/anthropic`、`@dsts/ai-sdk`。追踪导出见 `@dsts/observability`。

## 许可证

[MIT](./LICENSE)
