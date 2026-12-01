import type { Message } from "../clients/lm";
import { schema } from "../signatures/schema";
import { defineClassType } from "./type";

/** Input field type: prior conversation turns appended after the formatted prompt. */
const HistoryClass = class History extends Array<Message> {
  constructor(messages: readonly Message[] = []) {
    super();
    if (messages.length) {
      this.push(...messages);
    }
  }
};

export const History = defineClassType(HistoryClass, {
  schema: schema.custom<readonly Message[]>({
    validate: (value) => {
      if (value instanceof HistoryClass) {
        return { value: [...value] };
      }
      return Array.isArray(value)
        ? { value: value as readonly Message[] }
        : { issues: [{ message: "Expected conversation history" }] };
    },
    jsonSchema: {
      input: () => ({ type: "array" }),
      output: () => ({ type: "array" })
    }
  }),
  parse: (messages) => new HistoryClass(messages),
  format: (messages) => ({ type: "json", value: [...messages] })
});
