import type { Context } from "../primitives/context";
import type { ToolCall, ToolDefinition } from "../primitives/tool";
import { withCallbacks } from "../primitives/callbacks";

export type Message
  = | {
    readonly role: "system" | "user";
    readonly content: string;
    readonly images?: readonly string[];
  }
  | {
    readonly role: "assistant";
    readonly content: string;
    readonly images?: readonly string[];
    /** Native reasoning channel; omit when thought lived in `content` instead. */
    readonly reasoning?: string;
  }
  | {
    readonly role: "assistant";
    readonly toolCalls: readonly ToolCall[];
    readonly content?: string;
    readonly reasoning?: string;
  }
  | { readonly role: "tool"; readonly toolCallId: string; readonly content: string };

export interface LMRequest {
  readonly messages: readonly Message[];
  readonly tools?: readonly ToolDefinition[];
}

/** Token counts reported by the provider for one LM call. */
export interface LMUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly reasoningTokens?: number;
  readonly cachedInputTokens?: number;
}

export interface LMResponse {
  readonly text: string;
  readonly reasoning?: string;
  /** Present when the LM accepted the requested tools, even if it made no calls. */
  readonly toolCalls?: readonly ToolCall[];
  readonly usage?: LMUsage;
}

/** Normalize provider usage payloads into {@link LMUsage}. */
export function lmUsage(partial: {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly reasoningTokens?: number;
  readonly cachedInputTokens?: number;
}): LMUsage | undefined {
  const inputTokens = partial.inputTokens;
  const outputTokens = partial.outputTokens;
  if (typeof inputTokens !== "number" && typeof outputTokens !== "number") {
    return undefined;
  }
  const input = typeof inputTokens === "number" && Number.isFinite(inputTokens) ? Math.max(0, Math.trunc(inputTokens)) : 0;
  const output = typeof outputTokens === "number" && Number.isFinite(outputTokens) ? Math.max(0, Math.trunc(outputTokens)) : 0;
  const total = typeof partial.totalTokens === "number" && Number.isFinite(partial.totalTokens)
    ? Math.max(0, Math.trunc(partial.totalTokens))
    : input + output;
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: total,
    ...(typeof partial.reasoningTokens === "number" && Number.isFinite(partial.reasoningTokens)
      ? { reasoningTokens: Math.max(0, Math.trunc(partial.reasoningTokens)) }
      : {}),
    ...(typeof partial.cachedInputTokens === "number" && Number.isFinite(partial.cachedInputTokens)
      ? { cachedInputTokens: Math.max(0, Math.trunc(partial.cachedInputTokens)) }
      : {})
  };
}

export type LMFeature = "tools" | "reasoning" | "vision" | "streaming";

export interface LMCapabilityOptions {
  readonly stream?: boolean;
  readonly context?: Context;
}

type LMToolInputEvent
  = | { readonly type: "tool-input-start"; readonly toolCallId: string; readonly toolName: string }
    | { readonly type: "tool-input-delta"; readonly toolCallId: string; readonly delta: string }
    | { readonly type: "tool-input-complete"; readonly toolCallId: string };

export type LMDelta
  = | { readonly type: "text-delta" | "reasoning-delta"; readonly delta: string }
    | { readonly type: "tool-call-delta"; readonly index: number; readonly call: ToolCall; readonly inputEvent?: LMToolInputEvent };

export type LMStreamPart
  = | LMDelta
    | { readonly type: "finish"; readonly response?: LMResponse };

export interface LM {
  readonly modelId?: string;
  readonly provider?: string;
  generate: (request: LMRequest, context?: Context) => Promise<LMResponse>;
  /** Present when the LM supports streaming. */
  stream?: (request: LMRequest, context?: Context) => AsyncIterable<LMStreamPart>;
  /** Features available for the selected mode and context. */
  supports?: (options?: LMCapabilityOptions) => readonly LMFeature[];
}

export function traceLM(
  lm: LM,
  name: string,
  input: unknown,
  options: Context | undefined,
  run: (options?: Context) => LMResponse | PromiseLike<LMResponse>,
): Promise<LMResponse> {
  const settings = options?.modelSettings;
  return withCallbacks(options, {
    kind: "lm",
    name,
    input,
    model: lm.modelId,
    provider: lm.provider,
    meta: {
      modelType: "chat",
      ...(settings?.temperature !== undefined ? { temperature: settings.temperature } : {}),
      ...(settings?.topP !== undefined ? { topP: settings.topP } : {}),
      ...(settings?.maxTokens !== undefined ? { maxTokens: settings.maxTokens } : {})
    }
  }, async (scope) => {
    const response = await run(scope);
    if (response.usage) {
      scope?.usageTracker?.add(response.usage, {
        ...(lm.modelId !== undefined ? { modelId: lm.modelId } : {}),
        ...(lm.provider !== undefined ? { provider: lm.provider } : {})
      });
    }
    return response;
  });
}
