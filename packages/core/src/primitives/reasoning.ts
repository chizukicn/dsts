import { schema } from "../signatures/schema";
import { defineClassType } from "./type";

type ReasoningRaw = string | { readonly content: string; readonly native?: boolean };

const ReasoningClass = class Reasoning {
  readonly content: string;
  /** True when filled from the provider native reasoning channel (not completion text). */
  declare readonly native?: true;

  constructor(content: string, options?: { readonly native?: boolean }) {
    this.content = content;
    if (options?.native) {
      this.native = true;
    }
  }
};

export const Reasoning = defineClassType(ReasoningClass, {
  // Wire/prompt JSON schema stays a plain string; runtime also accepts tagged objects
  // so adapters can mark native-channel fills.
  schema: schema.custom<ReasoningRaw, ReasoningRaw>({
    validate(value) {
      if (typeof value === "string") {
        return { value };
      }
      if (value instanceof ReasoningClass) {
        return {
          value: {
            content: value.content,
            ...(value.native ? { native: true as const } : {})
          }
        };
      }
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const content = (value as { content?: unknown }).content;
        if (typeof content === "string") {
          return {
            value: {
              content,
              ...((value as { native?: unknown }).native === true ? { native: true as const } : {})
            }
          };
        }
      }
      return { issues: [{ message: "Expected reasoning text" }] };
    },
    jsonSchema: {
      input: () => ({ type: "string" }),
      output: () => ({ type: "string" })
    }
  }),
  parse(raw) {
    if (typeof raw === "string") {
      return new ReasoningClass(raw);
    }
    return new ReasoningClass(raw.content, raw.native ? { native: true } : undefined);
  },
  format({ content }) {
    return { type: "text", text: content };
  }
});
