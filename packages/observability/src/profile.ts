import type { CallDetails, CallEnd, LMUsage } from "@dsts/core";

/**
 * Maps semantic DSTS call events onto a concrete observability backend.
 * Third-party backends only need to implement this interface.
 */
export interface TraceProfile {
  readonly name: string;
  readonly inputKey: string;
  readonly outputKey: string;
  readonly captureInputsOnStart?: boolean;
  readonly defaultCapture?: boolean;
  readonly spanName: (event: CallDetails) => string;
  /** Span attributes, including any backend-specific type/kind fields. */
  readonly attributes: (event: CallDetails) => Record<string, unknown>;
}

/** Read {@link LMUsage} from an LM call's completed output, if present. */
export function lmOutputUsage(event: Pick<Extract<CallEnd, { status: "success" }>, "kind" | "output">): LMUsage | undefined {
  if (event.kind !== "lm" || !event.output || typeof event.output !== "object" || Array.isArray(event.output)) {
    return undefined;
  }
  const usage = (event.output as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) {
    return undefined;
  }
  const record = usage as Partial<LMUsage>;
  if (typeof record.inputTokens !== "number" && typeof record.outputTokens !== "number") {
    return undefined;
  }
  return usage as LMUsage;
}

/** Token-usage attributes for GenAI / MLflow backends (set on span end). */
export function usageAttributes(usage: LMUsage): Record<string, unknown> {
  return {
    "gen_ai.usage.input_tokens": usage.inputTokens,
    "gen_ai.usage.output_tokens": usage.outputTokens,
    ...(usage.cachedInputTokens !== undefined
      ? { "gen_ai.usage.cache_read.input_tokens": usage.cachedInputTokens }
      : {}),
    "mlflow.chat.tokenUsage": {
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      total_tokens: usage.totalTokens,
      ...(usage.cachedInputTokens !== undefined
        ? { cache_read_input_tokens: usage.cachedInputTokens }
        : {}),
      ...(usage.reasoningTokens !== undefined
        ? { reasoning_tokens: usage.reasoningTokens }
        : {})
    }
  };
}

export interface ToolMeta {
  readonly name?: string;
  readonly description?: unknown;
  readonly parameters?: unknown;
}

export function toolMeta(event: CallDetails): ToolMeta | undefined {
  const tool = event.meta?.tool;
  if (tool && typeof tool === "object" && !Array.isArray(tool)) {
    return tool as ToolMeta;
  }
  return undefined;
}

/** OpenTelemetry GenAI semantic conventions shared across backends. */
export function genAiAttributes(event: CallDetails): Record<string, unknown> {
  if (event.kind === "lm") {
    return {
      "gen_ai.operation.name": "chat",
      ...(event.model ? { "gen_ai.request.model": event.model } : {}),
      ...(event.provider ? { "gen_ai.provider.name": event.provider } : {}),
    };
  }
  if (event.kind === "tool") {
    return {
      "gen_ai.operation.name": "execute_tool",
      "gen_ai.tool.name": toolMeta(event)?.name ?? event.name
    };
  }
  return {};
}

/** Flatten semantic `meta` for backends that accept near-raw event metadata. */
export function flattenMeta(event: CallDetails): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!event.meta) {
    return out;
  }
  for (const [key, value] of Object.entries(event.meta)) {
    if (value === undefined || key === "tool") {
      continue;
    }
    out[key] = value;
  }
  const tool = toolMeta(event);
  if (tool) {
    if (tool.name !== undefined) {
      out.name = tool.name;
    }
    if (tool.description !== undefined) {
      out.description = tool.description;
    }
    if (tool.parameters !== undefined) {
      out.parameters = tool.parameters;
    }
  }
  return out;
}

export function encodeAttribute(value: unknown): string | number | boolean {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return typeof value === "string" ? JSON.stringify(value) : value;
  }
  return JSON.stringify(value);
}
