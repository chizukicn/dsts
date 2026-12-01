import type { PlaygroundUIMessage } from "@/lib/chat-message";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { getTranslations } from "next-intl/server";
import { getActiveModel } from "@/lib/config";
import { readConfig } from "@/lib/config-store";
import { writeDstsChatStream } from "@/lib/dsts-chat-stream";
import { conversationFromMessages, InvalidConversationError } from "@/lib/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const t = await getTranslations("Errors");
  let body: { messages?: PlaygroundUIMessage[] } | null;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: t("invalidJSON") }, { status: 400 });
  }

  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return Response.json({ error: t("invalidMessages") }, { status: 400 });
  }
  let config;
  try {
    config = await readConfig();
  } catch {
    return Response.json({ error: t("readConfig") }, { status: 500 });
  }
  const modelConfig = getActiveModel(config.models);
  if (!modelConfig) {
    return Response.json({ error: t("selectModel") }, { status: 400 });
  }

  let question: string;
  let conversation;
  let images: string[];
  try {
    ({ question, conversation, images } = conversationFromMessages(body.messages, t));
  } catch (error) {
    return Response.json({
      error: error instanceof InvalidConversationError ? error.message : t("invalidMessages")
    }, { status: 400 });
  }

  if (images.length && !modelConfig.model.supports.includes("vision")) {
    return Response.json({ error: t("visionRequired") }, { status: 400 });
  }

  const abortSignal = AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]);

  const stream = createUIMessageStream<PlaygroundUIMessage>({
    originalMessages: body.messages,
    execute: async ({ writer }) => {
      await writeDstsChatStream(writer, {
        question,
        conversation,
        images,
        abortSignal,
        modelConfig,
        adapter: config.adapter,
        observability: config.observability
      });
    },
    onError() {
      return t("requestFailed");
    }
  });

  return createUIMessageStreamResponse({ stream });
}
