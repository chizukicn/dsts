import type { ClientOptions } from "@anthropic-ai/sdk";
import type { Context, LM, LMFeature, LMUsage, Message, ModelSettings, ToolCall, ToolDefinition } from "@dsts/core";
import Anthropic from "@anthropic-ai/sdk";
import {
  lmUsage,
  parseImageDataURL,
  parseToolInput,
  requestWithTools,
  resolveSupports,
  ToolCallStream,
} from "@dsts/core";

function anthropicUsage(
  value: Anthropic.Usage | Anthropic.MessageDeltaUsage | null | undefined,
  previous?: LMUsage,
): LMUsage | undefined {
  if (!value) {
    return previous;
  }
  const cacheRead = "cache_read_input_tokens" in value && typeof value.cache_read_input_tokens === "number"
    ? value.cache_read_input_tokens
    : previous?.cachedInputTokens;
  return lmUsage({
    inputTokens: typeof value.input_tokens === "number" ? value.input_tokens : previous?.inputTokens,
    outputTokens: typeof value.output_tokens === "number" ? value.output_tokens : previous?.outputTokens,
    cachedInputTokens: cacheRead
  }) ?? previous;
}

type Messages = Anthropic["messages"];
type Params = Anthropic.MessageCreateParamsNonStreaming;

type AnthropicModelSettings = Pick<ModelSettings, "maxTokens">;

export interface AnthropicOptions extends AnthropicModelSettings {
  readonly thinking?: Params["thinking"];
  readonly supports?: readonly LMFeature[] | NonNullable<LM["supports"]>;
}

function validateMaxTokens(maxTokens: number): void {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new TypeError("maxTokens must be a positive integer");
  }
}

type ThinkingBlock = Anthropic.ThinkingBlock | Anthropic.RedactedThinkingBlock;

class ThinkingHistory {
  constructor(readonly blocks: readonly ThinkingBlock[]) {}
}

function withThinkingHistory(calls: readonly ToolCall[], blocks: readonly ThinkingBlock[]): readonly ToolCall[] {
  return blocks.length
    ? calls.map((call, index) => index === 0 ? { ...call, providerState: new ThinkingHistory(blocks) } : call)
    : calls;
}

function imageSource(url: string): Anthropic.ImageBlockParam["source"] {
  const embedded = parseImageDataURL(url);
  return embedded
    ? { type: "base64", media_type: embedded.mediaType, data: embedded.data }
    : { type: "url", url };
}

function request(model: string, maxTokens: number, history: readonly Message[], tools: readonly ToolDefinition[] = []): Params {
  const system: Anthropic.TextBlockParam[] = [];
  const messages: Anthropic.MessageParam[] = [];
  for (const message of history) {
    if (message.role === "system") {
      system.push({ type: "text", text: message.content });
    } else if (message.role === "tool") {
      messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content }] });
    } else if ("toolCalls" in message) {
      const history = message.toolCalls[0]?.providerState;
      messages.push({
        role: "assistant",
        content: [
          ...(history instanceof ThinkingHistory ? history.blocks : []),
          ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
          ...message.toolCalls.map(({ id, name, args }): Anthropic.ToolUseBlockParam => ({ type: "tool_use", id, name, input: parseToolInput(args) }))
        ]
      });
    } else {
      messages.push({
        role: message.role,
        content: message.images?.length
          ? [{ type: "text", text: message.content }, ...message.images.map((url): Anthropic.ImageBlockParam => ({
              type: "image",
              source: imageSource(url)
            }))]
          : message.content
      });
    }
  }
  return {
    model,
    max_tokens: maxTokens,
    messages,
    ...(system.length ? { system } : {}),
    ...(tools.length
      ? {
          tools: tools.map(({ name, description, parameters }) => ({
            name,
            description,
            input_schema: { ...parameters, type: "object" }
          })),
          tool_choice: tools.length === 1
            ? { type: "tool", name: tools[0].name, disable_parallel_tool_use: true }
            : { type: "auto" }
        }
      : {})
  };
}

function assertComplete(reason: Anthropic.Message["stop_reason"]): void {
  if (reason === "max_tokens" || reason === "model_context_window_exceeded" || reason === "refusal" || reason === "pause_turn") {
    throw new Error(`Anthropic response stopped with reason ${reason}`);
  }
}

async function* messageEvents(
  client: Pick<Messages, "create">,
  params: Params,
  signal?: AbortSignal,
  onUsage?: (usage: LMUsage) => void,
) {
  const send = () => client.create({ ...params, stream: true }, { signal });
  const stream = params.tools?.length ? await requestWithTools(send) : await send();
  let usage: LMUsage | undefined;
  for await (const event of stream) {
    signal?.throwIfAborted();
    if (event.type === "message_start") {
      usage = anthropicUsage(event.message.usage, usage);
      if (usage) {
        onUsage?.(usage);
      }
    } else if (event.type === "message_delta") {
      assertComplete(event.delta.stop_reason);
      usage = anthropicUsage(event.usage, usage);
      if (usage) {
        onUsage?.(usage);
      }
    }
    if (event.type === "message_stop") {
      return;
    }
    yield event;
  }
  signal?.throwIfAborted();
  throw new Error("Anthropic stream ended before message_stop");
}

export interface CreateAnthropicOptions extends ClientOptions, AnthropicModelSettings {}

interface AnthropicClient { readonly messages: Pick<Messages, "create"> }

export type AnthropicProvider = (model: string, options?: AnthropicOptions) => LM;

export function createAnthropic(options?: CreateAnthropicOptions): AnthropicProvider;
export function createAnthropic(client: AnthropicClient, defaults?: AnthropicModelSettings): AnthropicProvider;
export function createAnthropic(
  clientOrOptions: AnthropicClient | CreateAnthropicOptions = {},
  defaults: AnthropicModelSettings = {},
): AnthropicProvider {
  if ("messages" in clientOrOptions) {
    const { maxTokens } = defaults;
    return (model, options) => bindAnthropic(clientOrOptions, model, { maxTokens, ...options });
  }
  const { maxTokens, ...clientOptions } = clientOrOptions;
  const client = new Anthropic(clientOptions);
  return (model, options) => bindAnthropic(client, model, { maxTokens, ...options });
}

function bindAnthropic(
  client: AnthropicClient,
  model: string,
  defaults: AnthropicOptions = {},
): LM {
  if (!model.trim()) {
    throw new TypeError("model must not be empty");
  }
  const maxTokens = defaults.maxTokens ?? 1024;
  validateMaxTokens(maxTokens);
  const api = client.messages;
  const params = (messages: readonly Message[], options?: Context, tools: readonly ToolDefinition[] = []): Params => {
    const { maxTokens: contextMaxTokens, temperature, topP } = options?.modelSettings ?? {};
    if (temperature !== undefined || topP !== undefined) {
      throw new TypeError("Anthropic does not support temperature or topP");
    }
    const limit = contextMaxTokens ?? maxTokens;
    validateMaxTokens(limit);
    const thinking = defaults.thinking;
    return {
      thinking,
      ...request(model, limit, messages, tools),
      stream: false,
      ...(thinking && thinking.type !== "disabled" && tools.length ? { tool_choice: { type: "auto" } } : {})
    };
  };
  return {
    modelId: model,
    provider: "anthropic",
    supports: resolveSupports(defaults.supports, Boolean(defaults.thinking && defaults.thinking.type !== "disabled")),
    async generate({ messages, tools }, options) {
      const withTools = Boolean(tools?.length);
      const body = params(messages, options, tools);
      const send = () => api.create(body, { signal: options?.abortSignal });
      const response = withTools ? await requestWithTools(send) : await send();
      assertComplete(response.stop_reason);
      const thinking = response.content.filter((block) => block.type === "thinking" || block.type === "redacted_thinking");
      const calls = response.content.filter((block) => block.type === "tool_use").map(({ id, name, input }) => ({
        id,
        name,
        args: JSON.stringify(input)
      }));
      const reasoning = thinking.filter((block) => block.type === "thinking").map((block) => block.thinking).join("");
      const usage = anthropicUsage(response.usage);
      return {
        text: response.content.filter((block) => block.type === "text").map(({ text }) => text).join(""),
        ...(reasoning ? { reasoning } : {}),
        ...(withTools ? { toolCalls: withThinkingHistory(calls, thinking) } : {}),
        ...(usage ? { usage } : {})
      };
    },
    async* stream({ messages, tools }, options) {
      const withTools = Boolean(tools?.length);
      const body = params(messages, options, tools);
      const thinking = new Map<number, ThinkingBlock>();
      const pending = new Map<number, { id: string; name: string; initial: unknown; args: string }>();
      const calls = new ToolCallStream();
      let text = "";
      let thought = "";
      let usage: LMUsage | undefined;
      for await (const event of messageEvents(api, body, options?.abortSignal, (next) => {
        usage = next;
      })) {
        if (event.type === "content_block_start") {
          const block = event.content_block;
          if (block.type === "text" && block.text) {
            text += block.text;
            yield { type: "text-delta" as const, delta: block.text };
          } else if (block.type === "thinking" || block.type === "redacted_thinking") {
            thinking.set(event.index, { ...block });
            if (block.type === "thinking" && block.thinking) {
              thought += block.thinking;
              yield { type: "reasoning-delta" as const, delta: block.thinking };
            }
          } else if (withTools && block.type === "tool_use") {
            const { id, name, input } = block;
            pending.set(event.index, { id, name, initial: input, args: "" });
            yield calls.push({ type: "start", id, name });
          }
        } else if (event.type === "content_block_delta") {
          const { delta, index } = event;
          if (delta.type === "text_delta") {
            text += delta.text;
            yield { type: "text-delta" as const, delta: delta.text };
          } else if (delta.type === "thinking_delta" || delta.type === "signature_delta") {
            const block = thinking.get(index);
            if (block?.type === "thinking") {
              if (delta.type === "signature_delta") {
                block.signature = delta.signature;
              } else {
                block.thinking += delta.thinking;
                thought += delta.thinking;
                yield { type: "reasoning-delta" as const, delta: delta.thinking };
              }
            }
          } else if (delta.type === "input_json_delta") {
            const call = pending.get(index);
            if (call) {
              call.args += delta.partial_json;
              yield calls.push({ type: "delta", id: call.id, delta: delta.partial_json });
            }
          }
        } else if (event.type === "content_block_stop") {
          const call = pending.get(event.index);
          if (call) {
            pending.delete(event.index);
            const { id, name, args, initial } = call;
            yield calls.push({ type: "complete", call: { id, name, args: args || JSON.stringify(initial) } });
          }
        }
      }
      options?.abortSignal?.throwIfAborted();
      yield {
        type: "finish" as const,
        response: {
          text,
          ...(thought ? { reasoning: thought } : {}),
          ...(withTools ? { toolCalls: withThinkingHistory(calls.finish(), [...thinking.values()]) } : {}),
          ...(usage ? { usage } : {})
        }
      };
    }
  };
}
