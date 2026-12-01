import type { Message } from "../clients/lm";
import type { Example } from "../primitives/example";
import type { Signature, SignatureInput, SignatureOutput, SignatureShape } from "../signatures/signature";
import type { FieldDelta } from "../streams/field-stream";
import type { ToolInputObserver } from "./json-tool-input";
import { Adapter } from "./adapter";
import {
  chatUserOutputRequirements,
  checkFields,
  fieldTable,
  formatChatFieldStructure,
  isPlainTextField,
  objectValue,
  renderChatFields,
  renderMessage,
  systemMessage
} from "./format";
import { jsonToolInputStream } from "./json-tool-input";

export class ChatAdapter<I extends SignatureShape, O extends SignatureShape> extends Adapter<I, O> {
  protected override streamToolInputs = chatToolInputStream;
  override streamFields = chatFieldStream;

  protected override formatAssistant(signature: Signature<I, O>, values: Record<string, unknown>): Message {
    return renderMessage("assistant", (encode) => renderChatFields(values, signature.outputFields, encode, true));
  }

  format(
    signature: Signature<I, O>,
    demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[],
    inputs: SignatureOutput<I>,
  ): readonly Message[] {
    const messages: Message[] = [systemMessage(signature, formatChatFieldStructure(signature.inputFields, signature.outputFields))];
    for (const demo of demos) {
      messages.push(
        this.formatUser(demo.inputs, signature.inputFields),
        this.formatAssistant(signature, objectValue(demo.labels))
      );
    }
    const requirements = chatUserOutputRequirements(signature.outputFields);
    messages.push(this.formatUser(inputs, signature.inputFields, requirements));
    return messages;
  }

  parse(signature: Signature<I, O>, completion: string): unknown {
    const fields = fieldTable(signature.outputFields);
    const sections = [...completion.matchAll(/^\[\[ ## (.+?) ## \]\][ \t]*\r?$/gm)];
    const values: Record<string, unknown> = Object.create(null);
    if (!sections.length || completion.slice(0, sections[0].index).trim()) {
      throw new SyntaxError("Expected ChatAdapter field markers");
    }
    for (const [index, section] of sections.entries()) {
      const [, name] = section;
      const content = completion.slice(section.index + section[0].length, sections[index + 1]?.index).trim();
      if (name === "completed") {
        if (content || index !== sections.length - 1) {
          throw new SyntaxError("Expected completed marker at the end");
        }
        break;
      }
      if (Object.hasOwn(values, name) || (fields && !Object.hasOwn(fields, name))) {
        throw new SyntaxError(`Unexpected output field "${name}"`);
      }
      values[name] = isPlainTextField(signature.outputFields, name) ? content : JSON.parse(content);
    }
    checkFields(signature.outputFields, values);
    return { ...values };
  }
}

function chatToolInputStream(fields: readonly string[], observer: ToolInputObserver) {
  const selected = new Set(fields);
  let consume: ((chunk: string) => void) | undefined;
  return chatSections((field) => {
    consume = selected.has(field) ? jsonToolInputStream([field], observer) : undefined;
    consume?.(`{${JSON.stringify(field)}:`);
  }, (text) => consume?.(text));
}

function chatFieldStream(fields: readonly string[], outputFields: SignatureShape) {
  const selected = new Set(fields.filter((field) => isPlainTextField(outputFields, field)));
  let field: string | undefined;
  let started = false;
  let trailing = "";
  let events: FieldDelta[] = [];
  const consume = chatSections((name) => {
    if (field !== undefined) {
      events.push({ type: "field-delta", field, delta: "", end: true });
    }
    field = selected.has(name) ? name : undefined;
    started = false;
    trailing = "";
  }, (text) => {
    if (field === undefined) {
      return;
    }
    const chunk = started ? trailing + text : text.trimStart();
    const delta = chunk.trimEnd();
    trailing = chunk.slice(delta.length);
    if (delta) {
      started = true;
      events.push({ type: "field-delta", field, delta });
    }
  });
  return (chunk: string) => {
    events = [];
    consume(chunk);
    return events;
  };
}

function chatSections(onSection: (field: string) => void, onContent: (text: string) => void) {
  const marker = "[[ ## ";
  let prefix: string | undefined = "";
  return (chunk: string) => {
    const lines = chunk.split("\n");
    for (const [index, line] of lines.entries()) {
      const ended = index < lines.length - 1;
      if (prefix !== undefined) {
        const text = prefix + line;
        if (text.startsWith(marker) || marker.startsWith(text)) {
          if (!ended) {
            prefix = text;
            continue;
          }
          const field = /^\[\[ ## (.+?) ## \]\][ \t]*\r?$/.exec(text)?.[1];
          if (field !== undefined) {
            onSection(field);
          } else {
            onContent(`${text}\n`);
          }
          prefix = "";
          continue;
        }
        onContent(text);
      } else {
        onContent(line);
      }
      if (ended) {
        onContent("\n");
      }
      prefix = ended ? "" : undefined;
    }
  };
}
