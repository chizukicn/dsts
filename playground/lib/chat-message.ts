import type { UIMessage } from "ai";
import { z } from "zod";

/** Token usage attached to assistant messages (AI SDK message-metadata pattern). */
export const totalUsageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  totalTokens: z.number(),
  reasoningTokens: z.number().optional(),
  cachedInputTokens: z.number().optional()
});

export const messageMetadataSchema = z.object({
  model: z.string().optional(),
  totalUsage: totalUsageSchema.optional()
});

export type MessageMetadata = z.infer<typeof messageMetadataSchema>;
export type PlaygroundUIMessage = UIMessage<MessageMetadata>;

export function toMessageUsage(usage: {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly reasoningTokens?: number;
  readonly cachedInputTokens?: number;
}): z.infer<typeof totalUsageSchema> {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
    ...(usage.reasoningTokens !== undefined ? { reasoningTokens: usage.reasoningTokens } : {}),
    ...(usage.cachedInputTokens !== undefined ? { cachedInputTokens: usage.cachedInputTokens } : {})
  };
}
