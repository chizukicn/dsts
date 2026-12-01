import type { LanguageModelV3, LanguageModelV3FilePart, LanguageModelV3StreamPart, LanguageModelV4, LanguageModelV4FilePart, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { Context, LM, LMFeature, Message, ModelSettings, ToolDefinition } from "@dsts/core";
import {
  parseImageDataURL,
  parseToolInput,
  requestWithTools,
  resolveSupports,
  ToolCallStream,
} from "@dsts/core";

export type AISdkModel = LanguageModelV3 | LanguageModelV4;

function prompt<FilePart>(messages: readonly Message[], imagePart: (url: string) => FilePart) {
  const names = new Map<string, string>();
  return messages.map((message) => {
    if (message.role === "tool") {
      const toolName = names.get(message.toolCallId);
      if (!toolName) {
        throw new TypeError(`Missing tool call for result ${message.toolCallId}`);
      }
      return { role: "tool" as const, content: [{
        type: "tool-result" as const,
        toolCallId: message.toolCallId,
        toolName,
        output: { type: "text" as const, value: message.content }
      }] };
    }
    if ("toolCalls" in message) {
      const calls = message.toolCalls.map(({ id, name, args }) => {
        names.set(id, name);
        return { type: "tool-call" as const, toolCallId: id, toolName: name, input: parseToolInput(args) };
      });
      const text = message.content ? [{ type: "text" as const, text: message.content }] : [];
      return { role: "assistant" as const, content: [...text, ...calls] };
    }
    if (message.role === "system") {
      return { role: "system" as const, content: message.content };
    }
    return {
      role: message.role,
      content: [{ type: "text" as const, text: message.content }, ...message.images?.map(imagePart) ?? []]
    };
  });
}

function imagePartV3(url: string): LanguageModelV3FilePart {
  const embedded = parseImageDataURL(url);
  return embedded
    ? { type: "file", mediaType: embedded.mediaType, data: embedded.data }
    : { type: "file", mediaType: "image/*", data: new URL(url) };
}

function imagePartV4(url: string): LanguageModelV4FilePart {
  const embedded = parseImageDataURL(url);
  return embedded
    ? { type: "file", mediaType: embedded.mediaType, data: { type: "data", data: embedded.data } }
    : { type: "file", mediaType: "image", data: { type: "url", url: new URL(url) } };
}

function callOptions(tools: readonly ToolDefinition[], abortSignal?: AbortSignal) {
  return {
    abortSignal,
    ...(tools.length
      ? {
          tools: tools.map(({ name, description, parameters }) => ({
            type: "function" as const,
            name,
            description,
            inputSchema: parameters
          })),
          toolChoice: tools.length === 1
            ? { type: "tool" as const, toolName: tools[0].name }
            : { type: "auto" as const }
        }
      : {})
  };
}

function readFinishReason(reason: { unified: string }): void {
  if (reason.unified === "error" || reason.unified === "length" || reason.unified === "content-filter") {
    throw new Error(`AI SDK model stopped with reason ${reason.unified}`);
  }
}

async function* streamParts<Part extends { type: string }>(stream: ReadableStream<Part>, signal?: AbortSignal) {
  const reader = stream.getReader();
  const cancel = () => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        return;
      }
      yield value;
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export interface AISdkOptions extends ModelSettings {
  readonly supports?: readonly LMFeature[] | NonNullable<LM["supports"]>;
  readonly providerOptions?: Parameters<LanguageModelV3["doGenerate"]>[0]["providerOptions"];
}

export function fromAISdk(model: AISdkModel, { supports, providerOptions, ...defaults }: AISdkOptions = {}): LM {
  const requestSettings = (context?: Context) => {
    const { temperature, topP, maxTokens } = context?.modelSettings ?? {};
    return {
      temperature: temperature ?? defaults.temperature,
      topP: topP ?? defaults.topP,
      maxOutputTokens: maxTokens ?? defaults.maxTokens,
      providerOptions,
    };
  };
  const generate = (messages: readonly Message[], tools: readonly ToolDefinition[], context?: Context) => {
    const signal = context?.abortSignal;
    const options = { ...requestSettings(context), ...callOptions(tools, signal) };
    return model.specificationVersion === "v4"
      ? model.doGenerate({ ...options, prompt: prompt(messages, imagePartV4) })
      : model.doGenerate({ ...options, prompt: prompt(messages, imagePartV3) });
  };
  async function* modelStream(messages: readonly Message[], tools: readonly ToolDefinition[], context?: Context) {
    const signal = context?.abortSignal;
    const options = { ...requestSettings(context), ...callOptions(tools, signal) };
    const send = () => model.specificationVersion === "v4"
      ? model.doStream({ ...options, prompt: prompt(messages, imagePartV4) })
      : model.doStream({ ...options, prompt: prompt(messages, imagePartV3) });
    const result = tools.length ? await requestWithTools(send) : await send();
    let finished = false;
    for await (const part of streamParts<LanguageModelV3StreamPart | LanguageModelV4StreamPart>(result.stream, signal)) {
      if (part.type === "error") {
        throw part.error instanceof Error ? part.error : new Error("AI SDK model stream returned an error", { cause: part.error });
      }
      if (part.type === "finish") {
        readFinishReason(part.finishReason);
        finished = true;
      }
      yield part;
    }
    if (!finished) {
      throw new Error("AI SDK model stream ended before the finish event");
    }
  }
  return {
    modelId: model.modelId,
    provider: model.provider,
    supports: resolveSupports(supports),
    async generate({ messages, tools = [] }, context) {
      const send = () => generate(messages, tools, context);
      const response = tools.length ? await requestWithTools(send) : await send();
      readFinishReason(response.finishReason);
      const reasoning = response.content.filter((part) => part.type === "reasoning").map(({ text }) => text).join("");
      return {
        text: response.content.filter((part) => part.type === "text").map(({ text }) => text).join(""),
        ...(reasoning ? { reasoning } : {}),
        ...(tools.length
          ? { toolCalls: response.content.flatMap((part) => part.type === "tool-call" && !part.providerExecuted
              ? [{ id: part.toolCallId, name: part.toolName, args: part.input }]
              : []) }
          : {})
      };
    },
    async* stream({ messages, tools = [] }, context) {
      const calls = new ToolCallStream();
      const pending = new Set<string>();
      let text = "";
      let thought = "";
      for await (const part of modelStream(messages, tools, context)) {
        if (part.type === "text-delta") {
          text += part.delta;
          yield { type: "text-delta" as const, delta: part.delta };
        } else if (part.type === "reasoning-delta") {
          thought += part.delta;
          yield { type: "reasoning-delta" as const, delta: part.delta };
        } else if (tools.length && part.type === "tool-input-start" && !part.providerExecuted) {
          pending.add(part.id);
          yield calls.push({ type: "start", id: part.id, name: part.toolName });
        } else if (part.type === "tool-input-delta" && pending.has(part.id)) {
          yield calls.push({ type: "delta", id: part.id, delta: part.delta });
        } else if (tools.length && part.type === "tool-call" && !part.providerExecuted) {
          pending.delete(part.toolCallId);
          yield calls.push({ type: "complete", call: { id: part.toolCallId, name: part.toolName, args: part.input } });
        }
      }
      context?.abortSignal?.throwIfAborted();
      yield {
        type: "finish" as const,
        response: { text, ...(thought ? { reasoning: thought } : {}), ...(tools.length ? { toolCalls: calls.finish() } : {}) }
      };
    }
  };
}
