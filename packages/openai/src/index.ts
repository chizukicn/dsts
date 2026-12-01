import type { Context, LM, LMFeature, LMResponse, LMUsage, Message, ModelSettings, ToolCall, ToolDefinition } from "@dsts/core";
import type { ClientOptions } from "openai";
import { lmUsage, requestWithTools, resolveSupports, ToolCallStream } from "@dsts/core";
import OpenAI from "openai";

function responseUsage(value: OpenAI.Responses.Response["usage"] | null | undefined): LMUsage | undefined {
  if (!value) {
    return undefined;
  }
  return lmUsage({
    inputTokens: value.input_tokens,
    outputTokens: value.output_tokens,
    totalTokens: value.total_tokens,
    cachedInputTokens: value.input_tokens_details?.cached_tokens,
    reasoningTokens: value.output_tokens_details?.reasoning_tokens
  });
}

type Responses = OpenAI["responses"];
type Params = OpenAI.Responses.ResponseCreateParamsNonStreaming;
type InputItem = OpenAI.Responses.ResponseInputItem;
type OutputItem = OpenAI.Responses.ResponseOutputItem;

class ResponseHistory {
  readonly #output: readonly InputItem[];

  constructor(output: readonly InputItem[]) {
    this.#output = output;
  }

  input(): InputItem[] {
    return [...this.#output];
  }
}

function request(model: string, messages: readonly Message[], tools: readonly ToolDefinition[] = []): Params {
  const replayedCallIds = new Map<string, string>();
  const input = messages.flatMap((message): InputItem[] => {
    if (message.role === "tool") {
      return [{
        type: "function_call_output",
        call_id: replayedCallIds.get(message.toolCallId) ?? message.toolCallId,
        output: message.content
      }];
    }
    if ("toolCalls" in message) {
      const state = message.toolCalls[0]?.providerState;
      if (state instanceof ResponseHistory) {
        const items = state.input();
        const calls = items.filter((item) => item.type === "function_call");
        for (const [index, call] of message.toolCalls.entries()) {
          const replayed = calls[index];
          if (replayed) {
            replayedCallIds.set(call.id, replayed.call_id);
          }
        }
        return items;
      }
      return [
        ...(message.content ? [{ role: "assistant" as const, content: message.content }] : []),
        ...message.toolCalls.map(({ id, name, args }): InputItem => ({
          type: "function_call",
          call_id: id,
          name,
          arguments: args
        }))
      ];
    }
    return [{
      role: message.role,
      content: message.images?.length
        ? [{ type: "input_text", text: message.content }, ...message.images.map((image_url) => ({
            type: "input_image" as const,
            image_url,
            detail: "auto" as const
          }))]
        : message.content
    }];
  });
  return {
    model,
    input,
    store: false,
    ...(tools.length
      ? {
          tools: tools.map(({ name, description, parameters }) => ({ type: "function", name, description, parameters, strict: false })),
          include: ["reasoning.encrypted_content"],
          parallel_tool_calls: tools.length > 1,
          tool_choice: tools.length === 1 ? { type: "function", name: tools[0].name } : "auto"
        }
      : {})
  };
}

function outputText(output: readonly OutputItem[]): string {
  return output.flatMap((item) => item.type === "message"
    ? item.content.flatMap((part) => part.type === "output_text" ? [part.text] : [])
    : []).join("");
}

function assertCompleted(response: OpenAI.Responses.Response): void {
  if (response.status !== "completed") {
    throw new Error(response.error?.message ?? `OpenAI response ended with status ${response.status}`);
  }
}

function callFrom({ call_id, name, arguments: args }: OpenAI.Responses.ResponseFunctionToolCall) {
  return { id: call_id, name, args };
}

function attachHistory(calls: readonly ToolCall[], output: readonly OutputItem[]): readonly ToolCall[] {
  return calls.map((call, index) => index === 0 ? { ...call, providerState: new ResponseHistory(output.filter((item) => item.type === "reasoning" || item.type === "message" || item.type === "function_call")) } : call);
}

function modelResponse(
  output: readonly OutputItem[],
  withTools: boolean,
  usage?: LMUsage,
): LMResponse {
  const reasoning = output.flatMap((item) => item.type === "reasoning" ? item.summary.map((part) => part.text) : []).join("");
  return {
    text: outputText(output),
    ...(reasoning ? { reasoning } : {}),
    ...(withTools
      ? { toolCalls: attachHistory(output.filter((item) => item.type === "function_call").map(callFrom), output) }
      : {}),
    ...(usage ? { usage } : {})
  };
}

async function* responseEvents(
  client: Pick<Responses, "create">,
  params: Params,
  signal?: AbortSignal,
  completed?: (response: OpenAI.Responses.Response) => void,
) {
  const send = () => client.create({ ...params, stream: true }, { signal });
  const stream = params.tools?.length ? await requestWithTools(send) : await send();
  for await (const event of stream) {
    signal?.throwIfAborted();
    if (event.type === "error") {
      throw new Error(event.message);
    }
    if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "response.completed") {
      assertCompleted(event.response);
      completed?.(event.response);
      return;
    }
    yield event;
  }
  signal?.throwIfAborted();
  throw new Error("OpenAI stream ended before response.completed");
}

export interface OpenAIOptions extends ModelSettings {
  readonly reasoning?: boolean | NonNullable<Params["reasoning"]>;
  readonly supports?: readonly LMFeature[] | NonNullable<LM["supports"]>;
}

export interface CreateOpenAIOptions extends ClientOptions, ModelSettings {}

interface OpenAIClient { readonly responses: Pick<Responses, "create"> }

export type OpenAIProvider = (model: string, options?: OpenAIOptions) => LM;

export function createOpenAI(options?: CreateOpenAIOptions): OpenAIProvider;
export function createOpenAI(client: OpenAIClient, defaults?: ModelSettings): OpenAIProvider;
export function createOpenAI(
  clientOrOptions: OpenAIClient | CreateOpenAIOptions = {},
  defaults: ModelSettings = {},
): OpenAIProvider {
  if ("responses" in clientOrOptions) {
    const { maxTokens, temperature, topP } = defaults;
    return (model, options) => bindOpenAI(clientOrOptions, model, { maxTokens, temperature, topP, ...options });
  }
  const {
    maxTokens,
    temperature,
    topP,
    ...clientOptions
  } = clientOrOptions;
  const client = new OpenAI(clientOptions);
  return (model, options) => bindOpenAI(client, model, { maxTokens, temperature, topP, ...options });
}

function bindOpenAI(
  client: OpenAIClient,
  model: string,
  defaults: OpenAIOptions = {},
): LM {
  if (!model.trim()) {
    throw new TypeError("model must not be empty");
  }
  const responses = client.responses;
  const params = (messages: readonly Message[], options?: Context, tools: readonly ToolDefinition[] = []): Params => {
    const { maxTokens, temperature, topP } = options?.modelSettings ?? {};
    const reasoning = defaults.reasoning;
    const reasoningConfig = reasoning === true ? {} : reasoning;
    return {
      max_output_tokens: maxTokens ?? defaults.maxTokens,
      temperature: temperature ?? defaults.temperature,
      top_p: topP ?? defaults.topP,
      ...(reasoningConfig
        ? { reasoning: { summary: "auto" as const, ...reasoningConfig } }
        : {}),
      ...request(model, messages, tools),
      stream: false
    };
  };
  return {
    modelId: model,
    provider: "openai",
    supports: resolveSupports(defaults.supports, Boolean(defaults.reasoning)),
    async generate({ messages, tools }, options) {
      const body = params(messages, options, tools);
      const withTools = Boolean(tools?.length);
      const send = () => responses.create(body, { signal: options?.abortSignal });
      const response = withTools ? await requestWithTools(send) : await send();
      assertCompleted(response);
      return modelResponse(response.output, withTools, responseUsage(response.usage));
    },
    async* stream({ messages, tools }, options) {
      const body = params(messages, options, tools);
      const withTools = Boolean(tools?.length);
      const calls = new ToolCallStream();
      const ids = new Map<string, string>();
      let output: readonly OutputItem[] = [];
      let usage: LMUsage | undefined;
      for await (const event of responseEvents(responses, body, options?.abortSignal, (response) => {
        output = response.output;
        usage = responseUsage(response.usage);
      })) {
        if (event.type === "response.output_text.delta") {
          yield { type: "text-delta" as const, delta: event.delta };
        } else if (event.type === "response.reasoning_summary_text.delta") {
          yield { type: "reasoning-delta" as const, delta: event.delta };
        } else if (event.type === "response.output_item.added" && event.item.type === "function_call" && event.item.id) {
          ids.set(event.item.id, event.item.call_id);
          yield calls.push({ type: "start", id: event.item.call_id, name: event.item.name });
        } else if (event.type === "response.function_call_arguments.delta") {
          const id = ids.get(event.item_id);
          if (id) {
            yield calls.push({ type: "delta", id, delta: event.delta });
          }
        } else if (event.type === "response.output_item.done" && event.item.type === "function_call") {
          yield calls.push({ type: "complete", call: callFrom(event.item) });
        }
      }
      calls.finish();
      options?.abortSignal?.throwIfAborted();
      yield { type: "finish" as const, response: modelResponse(output, withTools, usage) };
    }
  };
}
