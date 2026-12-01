import type { TypeOptions } from "./type";
import { schema } from "../signatures/schema";
import { defineClassType } from "./type";

const CodeClass = class Code {
  readonly text: string;
  declare readonly language?: string;

  constructor(text: string, language?: string) {
    checkLanguage(language);
    this.text = text;
    if (language !== undefined) {
      this.language = language;
    }
  }

  toString(): string {
    const longest = [...this.text.matchAll(/`+/g)].reduce((length, match) => Math.max(length, match[0].length), 2);
    const fence = "`".repeat(longest + 1);
    return `${fence}${this.language ?? ""}\n${this.text}\n${fence}`;
  }
};

export const Code = defineClassType(CodeClass, {
  schema: schema.string("Source code."),
  parse(source, { language }: TypeOptions & { language?: string }) {
    checkLanguage(language);
    const parsed = parseCode(source);
    if (language && parsed.language && parsed.language.toLowerCase() !== language.toLowerCase()) {
      throw new TypeError(`Expected ${language} code`);
    }
    return new CodeClass(parsed.text, language ?? parsed.language);
  },
  format: (code) => ({ type: "text", text: code.toString() })
});

function checkLanguage(language?: string): void {
  if (language !== undefined && !/^[\w.+#-]+$/.test(language)) {
    throw new TypeError("Expected a single Markdown code language tag");
  }
}

function parseCode(value: string) {
  const block = /^(`{3,}|~{3,})[ \t]*(?:([\w.+#-]+)[ \t]*)?\r?\n([\s\S]*?)\r?\n\1$/.exec(value.trim());
  return block ? { text: block[3], language: block[2] } : { text: value, language: undefined };
}
