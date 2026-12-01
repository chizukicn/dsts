import type { FileUIPart, UIMessage } from "ai";
import type { useTranslations } from "next-intl";
import type { ConversationTurn } from "@/lib/agent";

export function messageText(message: UIMessage): string {
  return message.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("")
    .trim();
}

export function messageImages(message: UIMessage): string[] {
  return message.parts
    .filter((part): part is FileUIPart =>
      part.type === "file"
      && typeof part.url === "string"
      && Boolean(part.mediaType?.startsWith("image/")))
    .map((part) => part.url);
}

export function messagePartsInDisplayOrder(message: UIMessage) {
  const parts = message.parts.map((part, partIndex) => ({ part, partIndex }));
  if (message.role !== "assistant") {
    return parts;
  }
  return [
    ...parts.filter(({ part }) => part.type !== "text"),
    ...parts.filter(({ part }) => part.type === "text")
  ];
}

export class InvalidConversationError extends Error {}

export function conversationFromMessages(messages: UIMessage[], t: ReturnType<typeof useTranslations<"Errors">>): {
  question: string;
  conversation: ConversationTurn[];
  images: string[];
} {
  if (!messages.length) {
    throw new InvalidConversationError(t("invalidMessages"));
  }

  const last = messages.at(-1);
  if (!last || last.role !== "user") {
    throw new InvalidConversationError(t("lastUser"));
  }

  const question = messageText(last);
  const images = messageImages(last);
  if (!question && !images.length) {
    throw new InvalidConversationError(t("emptyMessage"));
  }

  const conversation: ConversationTurn[] = [];
  let pendingQuestion: string | undefined;

  for (const message of messages.slice(0, -1)) {
    const text = messageText(message);
    if (!text) {
      continue;
    }
    if (message.role === "user") {
      pendingQuestion = text;
      continue;
    }
    if (message.role === "assistant" && pendingQuestion) {
      conversation.push({ question: pendingQuestion, answer: text });
      pendingQuestion = undefined;
    }
  }

  return {
    question,
    conversation: conversation.slice(-12),
    images
  };
}
