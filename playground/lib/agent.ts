import type { AdapterKind } from "@/lib/config";
import { ChatAdapter, Image, JSONAdapter, ReAct, schema, Signature, streamify } from "@dsts/core";
import { getCurrentTime, getWeather, readMemory, writeMemory } from "@/lib/tools";

const turnSchema = schema.object({
  question: schema.string(),
  answer: schema.string()
});

export interface ConversationTurn {
  question: string;
  answer: string;
}

const signature = Signature.with({
  instructions: [
    "Answer the latest question clearly and briefly.",
    "Reply in the language of the latest question unless the user requests another language.",
    "Use conversation for follow-up context.",
    "When images are provided, inspect them and ground your answer in what you see.",
    "The question may be empty when the user only attached images — describe or answer based on the images.",
    "Use getCurrentTime when the user asks about the current time or date.",
    "Use getWeather when the user asks about weather in a place.",
    "Use writeMemory when the user asks to write text to temporary memory, and readMemory when they ask to read it.",
    "If the user asks to write and read back a value, call writeMemory first and wait for its result before calling readMemory."
  ].join(" "),
  inputFields: schema.object({
    question: schema.string("The latest user message. May be empty when only images are attached."),
    conversation: schema.array(turnSchema, "Prior Q&A turns for follow-up context."),
    images: schema.optional(schema.array(schema.type(Image), "Images attached to the latest user message."))
  }),
  outputFields: schema.object({
    answer: schema.string("The assistant reply.")
  })
});

const adapters = {
  chat: new ChatAdapter({ nativeTools: true }),
  json: new JSONAdapter({ nativeTools: true })
} as const;

export function getPlaygroundAdapter(kind: AdapterKind) {
  return adapters[kind];
}

export const agent = new ReAct(signature, {
  tools: [getCurrentTime, getWeather, writeMemory, readMemory]
});

export const chat = streamify(agent, {
  listeners: ["answer", "nextThought"]
});
