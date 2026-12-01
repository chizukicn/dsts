import type { Callback, Context, LMUsage } from "@dsts/core";
import type { UIMessageStreamWriter } from "ai";
import type { ConversationTurn } from "@/lib/agent";
import type { PlaygroundUIMessage } from "@/lib/chat-message";
import type { AdapterKind, ModelConfig } from "@/lib/config";
import type { StoredObservability, StoredProvider } from "@/lib/config-store";
import { nanoid } from "nanoid";
import { getTranslations } from "next-intl/server";
import { after } from "next/server";
import { agent, chat, getPlaygroundAdapter } from "@/lib/agent";
import { toMessageUsage } from "@/lib/chat-message";
import { getLm } from "@/lib/model-provider";
import { getTraceExporter } from "@/lib/observability";

interface StreamState {
  reasoningId?: string;
  textId?: string;
  answerPreview: string;
}

function endReasoning(writer: UIMessageStreamWriter<PlaygroundUIMessage>, state: StreamState) {
  if (!state.reasoningId) {
    return;
  }
  writer.write({ type: "reasoning-end", id: state.reasoningId });
  state.reasoningId = undefined;
}

function ensureReasoning(writer: UIMessageStreamWriter<PlaygroundUIMessage>, state: StreamState): string {
  if (state.reasoningId) {
    return state.reasoningId;
  }
  const id = nanoid();
  state.reasoningId = id;
  writer.write({ type: "reasoning-start", id });
  return id;
}

function ensureText(writer: UIMessageStreamWriter<PlaygroundUIMessage>, state: StreamState): string {
  if (state.textId) {
    return state.textId;
  }
  endReasoning(writer, state);
  const id = nanoid();
  state.textId = id;
  writer.write({ type: "text-start", id });
  return id;
}

export async function writeDstsChatStream(
  writer: UIMessageStreamWriter<PlaygroundUIMessage>,
  input: {
    question: string;
    conversation: ConversationTurn[];
    images?: readonly string[];
    abortSignal: AbortSignal;
    modelConfig: { provider: StoredProvider; model: ModelConfig };
    adapter: AdapterKind;
    observability: StoredObservability;
  }
): Promise<void> {
  const lm = getLm(input.modelConfig.provider, input.modelConfig.model);
  const t = await getTranslations("Errors");
  const exporter = getTraceExporter(input.observability);
  const state: StreamState = { answerPreview: "" };
  let totalUsage: LMUsage | undefined;
  const toolCallback: Callback = {
    async onToolStart({ toolCallId, name: toolName, input }) {
      if (toolName === "submit") {
        return;
      }
      endReasoning(writer, state);
      writer.write({ type: "tool-input-start", toolCallId, toolName, dynamic: true });
      for await (const inputTextDelta of input.deltas) {
        writer.write({ type: "tool-input-delta", toolCallId, inputTextDelta });
      }
      writer.write({ type: "tool-input-available", toolCallId, toolName, input: await input.ready, dynamic: true });
    },
    onToolEnd(event) {
      if (event.name === "submit") {
        return;
      }
      const { toolCallId } = event;
      if (event.status === "success") {
        writer.write({ type: "tool-output-available", toolCallId, output: event.output, dynamic: true });
      } else if (event.input !== undefined) {
        writer.write({ type: "tool-output-error", toolCallId, errorText: t("toolFailed"), dynamic: true });
      } else {
        writer.write({
          type: "tool-input-error",
          toolCallId,
          toolName: event.name,
          input: null,
          errorText: t("toolFailed"),
          dynamic: true
        });
      }
    }
  };

  const context: Context = {
    lm,
    adapter: getPlaygroundAdapter(input.adapter),
    abortSignal: input.abortSignal,
    callbacks: [
      toolCallback,
      ...(exporter ? [exporter.callback] : [])
    ]
  };

  try {
    writer.write({
      type: "start",
      messageMetadata: {
        ...(lm.modelId !== undefined ? { model: lm.modelId } : {})
      }
    });

    const agentInput = {
      question: input.question,
      conversation: input.conversation,
      ...(input.images?.length ? { images: [...input.images] } : {})
    };
    if (!lm.supports?.({ stream: true, context }).includes("streaming")) {
      const prediction = await agent(agentInput, context);
      totalUsage = prediction.lmUsage;
      const reasoning = prediction.history.map((turn) => turn.nextThought?.content).filter(Boolean).join("\n\n");
      if (reasoning) {
        const id = ensureReasoning(writer, state);
        writer.write({ type: "reasoning-delta", id, delta: reasoning });
      }
      const id = ensureText(writer, state);
      writer.write({ type: "text-delta", id, delta: prediction.values.answer });
      return;
    }
    for await (const event of chat(agentInput, context)) {
      if (event.type === "field-delta") {
        if (event.field === "nextThought" || event.field === "reasoning") {
          const id = ensureReasoning(writer, state);
          writer.write({
            type: "reasoning-delta",
            id,
            delta: event.delta
          });
          continue;
        }

        state.answerPreview += event.delta;
        const id = ensureText(writer, state);
        writer.write({
          type: "text-delta",
          id,
          delta: event.delta
        });
        continue;
      }

      totalUsage = event.prediction.lmUsage;
      endReasoning(writer, state);
      const answer = event.prediction.values.answer;
      const prefixMatches = answer.startsWith(state.answerPreview);
      if (state.textId && !prefixMatches) {
        writer.write({ type: "text-end", id: state.textId });
        state.textId = undefined;
      }
      const remaining = prefixMatches ? answer.slice(state.answerPreview.length) : answer;
      if (remaining) {
        const id = ensureText(writer, state);
        writer.write({ type: "text-delta", id, delta: remaining });
      }
      if (state.textId) {
        writer.write({ type: "text-end", id: state.textId });
        state.textId = undefined;
      }
    }
  } finally {
    endReasoning(writer, state);
    if (state.textId) {
      writer.write({ type: "text-end", id: state.textId });
    }
    if (totalUsage) {
      writer.write({
        type: "message-metadata",
        messageMetadata: { totalUsage: toMessageUsage(totalUsage) }
      });
    }
    if (exporter) {
      after(() => exporter.shutdown().catch(() => undefined));
    }
  }
}
