import type { Context } from "../primitives/context";
import type { ToolCall, ToolDefinition } from "../primitives/tool";
import type { LM, LMFeature, LMRequest, LMUsage, Message } from "./lm";
import type { ModelSettings } from "./model-settings";
import { isUnsupportedToolRequest, UnsupportedToolCallingError } from "../primitives/tool";
import { endpoint, postJSON, postResponse } from "./http";
import { lmUsage } from "./lm";
import { resolveSupports } from "./provider-utils";
import { readSSE } from "./sse";

function chatUsage(value: unknown): LMUsage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const usage = value as {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown };
    completion_tokens_details?: { reasoning_tokens?: unknown };
  };
  return lmUsage({
    inputTokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
    outputTokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : undefined,
    totalTokens: typeof usage.total_tokens === "number" ? usage.total_tokens : undefined,
    cachedInputTokens: typeof usage.prompt_tokens_details?.cached_tokens === "number"
      ? usage.prompt_tokens_details.cached_tokens
      : undefined,
    reasoningTokens: typeof usage.completion_tokens_details?.reasoning_tokens === "number"
      ? usage.completion_tokens_details.reasoning_tokens
      : undefined
  });
}

async function nativeToolError(response: Response): Promise<Error | undefined> {
  if (response.status !== 400 && response.status !== 422) {
    return;
  }
  const body = await response.json().catch(() => undefined) as {
    error?: { code?: unknown; message?: unknown };
  } | undefined;
  const { code, message } = body?.error ?? {};
  if (isUnsupportedToolRequest(response.status, code, message)) {
    return new UnsupportedToolCallingError();
  }
}

type ContentMessage = Exclude<Message, { role: "tool" } | { toolCalls: readonly ToolCall[] }>;

function encodeMessage(
  message: ContentMessage,
  extras?: { readonly reasoning?: string },
) {
  const { role, content } = message;
  const images = "images" in message ? message.images : undefined;
  return {
    role,
    content: images?.length
      ? [{ type: "text", text: content }, ...images.map((url: string) => ({ type: "image_url", image_url: { url } }))]
      : content,
    ...(extras?.reasoning !== undefined ? { reasoning_content: extras.reasoning } : {})
  };
}

function chatRequest(messages: readonly Message[], tools: readonly ToolDefinition[], reasoning: boolean) {
  return {
    messages: messages.map((message) => {
      if (message.role === "tool") {
        return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
      }
      if ("toolCalls" in message) {
        return {
          role: "assistant",
          ...(message.content !== undefined ? { content: message.content } : {}),
          ...(reasoning && message.reasoning !== undefined ? { reasoning_content: message.reasoning } : {}),
          ...(message.toolCalls.length
            ? { tool_calls: message.toolCalls.map(({ id, name, args }) => ({
                id,
                type: "function",
                function: { name, arguments: args }
              })) }
            : {})
        };
      }
      return encodeMessage(
        message as ContentMessage,
        reasoning && message.role === "assistant" && message.reasoning !== undefined
          ? { reasoning: message.reasoning }
          : undefined
      );
    }),
    ...(tools.length
      ? {
          tools: tools.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } })),
          tool_choice: tools.length === 1
            ? { type: "function", function: { name: tools[0].name } }
            : "auto",
          parallel_tool_calls: tools.length > 1
        }
      : {})
  };
}

interface ChatDelta {
  readonly content?: unknown;
  readonly reasoning_content?: unknown;
  readonly reasoning?: unknown;
  readonly usage?: unknown;
  readonly tool_calls?: readonly {
    index: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }[];
}

function parseToolCall(value: unknown): ToolCall {
  const call = value as { type?: unknown; id?: unknown; function?: { name?: unknown; arguments?: unknown } } | null;
  if (call?.type !== "function" || typeof call.id !== "string"
    || typeof call.function?.name !== "string" || typeof call.function.arguments !== "string") {
    throw new TypeError("Invalid Chat Completions tool call");
  }
  return { id: call.id, name: call.function.name, args: call.function.arguments };
}

async function* chatDeltas(response: Response, signal?: AbortSignal): AsyncGenerator<ChatDelta> {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    await response.body?.cancel();
    throw new TypeError("Expected a Chat Completions SSE stream");
  }
  for await (const data of readSSE(response.body, signal)) {
    signal?.throwIfAborted();
    const payload = data.trim();
    if (payload === "[DONE]") {
      return;
    }
    if (!payload) {
      continue;
    }
    const event = JSON.parse(payload) as {
      error?: unknown;
      usage?: unknown;
      choices?: readonly { delta?: ChatDelta }[];
    };
    if (event?.error) {
      throw new Error("Chat Completions stream returned an error");
    }
    const delta = event?.choices?.[0]?.delta;
    if (delta || event?.usage !== undefined) {
      yield { ...(delta ?? {}), ...(event?.usage !== undefined ? { usage: event.usage } : {}) };
    }
  }
  signal?.throwIfAborted();
  throw new Error("Chat Completions stream ended before [DONE]");
}

export interface OpenAICompatibleOptions extends ModelSettings {
  /**
   * Advertised LM features. Controls adapter native Reasoning/tools paths,
   * whether `reasoning_content` is sent in history, and the request-body
   * `thinking: { type: "enabled" | "disabled" }` toggle (DeepSeek-style).
   * Accepts a static list or the same callback shape as {@link LM.supports}.
   * Defaults to `["streaming", "tools", "vision"]`.
   */
  readonly supports?: readonly LMFeature[] | NonNullable<LM["supports"]>;
}

export interface CreateOpenAICompatibleOptions extends ModelSettings {
  readonly baseURL: string;
  readonly apiKey?: string;
  readonly fetch?: typeof fetch;
  /**
   * Extra attempts after the first request on transient failures
   * (408 / 409 / 429 / 5xx, connection errors). Default `2`, matching
   * the OpenAI and Anthropic SDKs. Set `0` to disable.
   */
  readonly maxRetries?: number;
}

export type OpenAICompatibleProvider = (model: string, options?: OpenAICompatibleOptions) => LM;

export function createOpenAICompatible({
  baseURL,
  apiKey,
  fetch: fetcher = globalThis.fetch,
  maxRetries = 2,
  maxTokens,
  temperature,
  topP,
}: CreateOpenAICompatibleOptions): OpenAICompatibleProvider {
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) {
    throw new RangeError(`maxRetries must be a nonnegative integer, got ${maxRetries}`);
  }
  const url = endpoint(baseURL, "chat/completions");
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return (model, options) => bindOpenAICompatible(
    model,
    { maxTokens, temperature, topP, ...options },
    url,
    headers,
    fetcher,
    maxRetries,
  );
}

function bindOpenAICompatible(
  modelId: string,
  { supports: supportsOption, ...defaults }: OpenAICompatibleOptions,
  url: ReturnType<typeof endpoint>,
  headers: Record<string, string>,
  fetcher: typeof fetch,
  maxRetries: number,
): LM {
  if (!modelId.trim()) {
    throw new TypeError("model must not be empty");
  }
  const supports = resolveSupports(supportsOption);

  const requestSettings = (context?: Context) => {
    const { temperature, topP, maxTokens } = context?.modelSettings ?? {};
    return {
      temperature: temperature ?? defaults.temperature,
      top_p: topP ?? defaults.topP,
      max_tokens: maxTokens ?? defaults.maxTokens
    };
  };
  const body = (
    { messages, tools = [] }: LMRequest,
    context: Context | undefined,
    stream: boolean,
  ) => {
    const features = supports({ stream, context });
    const reasoning = features.includes("reasoning");
    return {
      ...requestSettings(context),
      model: modelId,
      // Derived from supports — DeepSeek-style; other gateways may ignore or prefer
      // enable_thinking / reasoning_effort.
      thinking: { type: reasoning ? "enabled" : "disabled" },
      ...chatRequest(messages, tools, reasoning),
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {})
    };
  };
  return {
    modelId,
    provider: "openai-compatible",
    supports,
    async generate(request, context) {
      const withTools = Boolean(request.tools?.length);
      const response = await postJSON(fetcher, url, headers, body(request, context, false), {
        signal: context?.abortSignal,
        getError: withTools ? nativeToolError : undefined,
        maxRetries,
      }) as {
        choices?: readonly { message?: ChatDelta & { tool_calls?: unknown } }[];
        usage?: unknown;
      } | null;
      const message = response?.choices?.[0]?.message;
      if (!message || (!withTools && typeof message.content !== "string")) {
        throw new TypeError("Chat Completions response did not contain an assistant message with the requested output");
      }
      const calls = (withTools ? message.tool_calls : undefined) ?? [];
      if (!Array.isArray(calls)) {
        throw new TypeError("Expected an array of tool calls");
      }
      const thought = message.reasoning_content ?? message.reasoning;
      const usage = chatUsage(response?.usage);
      return {
        text: typeof message.content === "string" ? message.content : "",
        ...(typeof thought === "string" && thought ? { reasoning: thought } : {}),
        ...(withTools ? { toolCalls: calls.map(parseToolCall) } : {}),
        ...(usage ? { usage } : {})
      };
    },
    async* stream(request, context) {
      const withTools = Boolean(request.tools?.length);
      const signal = context?.abortSignal;
      const response = await postResponse(fetcher, url, headers, body(request, context, true), {
        signal,
        getError: withTools ? nativeToolError : undefined,
        maxRetries,
      });
      const calls = new Map<number, ToolCall>();
      const startedInputs = new Set<number>();
      const toolNames = request.tools?.map((tool) => tool.name) ?? [];
      let text = "";
      let thought = "";
      let usage: LMUsage | undefined;
      for await (const delta of chatDeltas(response, signal)) {
        if (delta.usage !== undefined) {
          usage = chatUsage(delta.usage) ?? usage;
        }
        const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
        if (typeof reasoningDelta === "string" && reasoningDelta) {
          thought += reasoningDelta;
          yield { type: "reasoning-delta" as const, delta: reasoningDelta };
        }
        if (typeof delta.content === "string" && delta.content) {
          text += delta.content;
          yield { type: "text-delta" as const, delta: delta.content };
        }
        for (const part of withTools ? delta.tool_calls ?? [] : []) {
          if (!Number.isSafeInteger(part.index) || part.index < 0) {
            throw new TypeError("Invalid streamed tool call index");
          }
          const previous = calls.get(part.index);
          const call = {
            id: (previous?.id ?? "") + (part.id ?? ""),
            name: (previous?.name ?? "") + (part.function?.name ?? ""),
            args: (previous?.args ?? "") + (part.function?.arguments ?? "")
          };
          calls.set(part.index, call);
          const started = startedInputs.has(part.index);
          const nameReady = !started && toolNames.includes(call.name)
            && !toolNames.some((name) => name !== call.name && name.startsWith(call.name));
          if (!started && call.id && call.name && (nameReady || call.args)) {
            startedInputs.add(part.index);
            yield {
              type: "tool-call-delta" as const,
              index: part.index,
              call: { ...call, args: "" },
              inputEvent: { type: "tool-input-start" as const, toolCallId: call.id, toolName: call.name }
            };
            if (!call.args) {
              continue;
            }
          }
          const argsDelta = started ? part.function?.arguments : call.args;
          yield {
            type: "tool-call-delta" as const,
            index: part.index,
            call,
            ...(startedInputs.has(part.index) && argsDelta && {
              inputEvent: { type: "tool-input-delta" as const, toolCallId: call.id, delta: argsDelta }
            })
          };
        }
      }
      signal?.throwIfAborted();
      const toolCalls = [...calls.entries()].sort(([left], [right]) => left - right).map(([, call]) => {
        if (!call.id || !call.name) {
          throw new TypeError("Incomplete streamed tool call");
        }
        return call;
      });
      yield {
        type: "finish" as const,
        response: {
          text,
          ...(thought ? { reasoning: thought } : {}),
          ...(withTools ? { toolCalls } : {}),
          ...(usage ? { usage } : {})
        }
      };
    }
  };
}
