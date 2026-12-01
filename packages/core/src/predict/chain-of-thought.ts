import type { SignatureArg } from "../signatures/signature";
import { signatureLabel } from "../adapters/format";
import { defineModule, resolveModuleSignature } from "../primitives/module";
import { Reasoning } from "../primitives/reasoning";
import { Predict } from "./predict";

type ChainOfThoughtOptions<Name extends string>
  = {
    readonly reasoningField?: Name;
    readonly predictId?: string;
  }
  & ("reasoning" extends Name ? unknown : { readonly reasoningField: Name });

export const ChainOfThought = defineModule(<const S extends SignatureArg, const Name extends string = "reasoning">(
  signatureArg: S,
  options?: ChainOfThoughtOptions<Name>,
) => {
  const signature = resolveModuleSignature(signatureArg);
  const field = (options?.reasoningField ?? "reasoning") as Name;
  if (!field.trim()) {
    throw new TypeError("reasoningField must not be empty");
  }
  const extended = signature.addOutputField(field, Reasoning, { position: "start" });
  const predict = new Predict(extended, { predictId: options?.predictId });
  return {
    name: "ChainOfThought",
    forward: predict,
    meta: { signature: signatureLabel(extended) },
    properties: { signature: extended, predict }
  };
});
