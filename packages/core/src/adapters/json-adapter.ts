import type { Message } from "../clients/lm";
import type { Example } from "../primitives/example";
import type { Signature, SignatureInput, SignatureOutput, SignatureShape } from "../signatures/signature";
import { jsonFieldStream } from "../streams/json-field-stream";
import { Adapter } from "./adapter";

import {
  checkFields,
  formatJsonFieldStructure,
  jsonUserOutputRequirements,
  objectValue,
  systemMessage
} from "./format";
import { jsonToolInputStream } from "./json-tool-input";

export class JSONAdapter<I extends SignatureShape, O extends SignatureShape> extends Adapter<I, O> {
  streamFields = jsonFieldStream;
  protected override streamToolInputs = jsonToolInputStream;

  format(
    signature: Signature<I, O>,
    demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[],
    inputs: SignatureOutput<I>,
  ): readonly Message[] {
    const messages: Message[] = [systemMessage(signature, formatJsonFieldStructure(signature.inputFields, signature.outputFields))];
    for (const demo of demos) {
      messages.push(
        this.formatUser(demo.inputs, signature.inputFields),
        this.formatAssistant(signature, objectValue(demo.labels))
      );
    }
    const requirements = jsonUserOutputRequirements(signature.outputFields);
    messages.push(this.formatUser(inputs, signature.inputFields, requirements));
    return messages;
  }

  parse(signature: Signature<I, O>, completion: string): unknown {
    const fenced = /^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i.exec(completion.trim());
    const values = objectValue(JSON.parse(fenced?.[1] ?? completion));
    checkFields(signature.outputFields, values);
    return values;
  }
}
