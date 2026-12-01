import type { Context } from "../primitives/context";
import type { SignatureArg, SignatureOutput } from "../signatures/signature";
import { signatureLabel } from "../adapters/format";
import { JSONAdapter } from "../adapters/json-adapter";
import { defineModule, resolveModuleSignature } from "../primitives/module";
import { Prediction } from "../primitives/prediction";
import { createIdGenerator } from "../utils/id";

const generatePredictId = createIdGenerator({ prefix: "predict", size: 16 });

export interface PredictOptions {
  readonly predictId?: string;
}

export const Predict = defineModule(<const S extends SignatureArg>(
  signatureArg: S,
  options?: PredictOptions,
) => {
  const signature = resolveModuleSignature(signatureArg);
  const predictId = options?.predictId ?? generatePredictId();

  async function forward(inputs: Parameters<typeof signature.validateInputs>[0], context?: Context) {
    const signal = context?.abortSignal;
    signal?.throwIfAborted();
    const lm = context?.lm;
    if (!lm) {
      throw new Error("No LM in context. Pass `{ lm }` as the second argument to the module call.");
    }
    const adapter = context?.adapter ?? new JSONAdapter();
    const demos = context?.demos ?? [];
    const values = await signature.validateInputs(inputs);
    signal?.throwIfAborted();
    const parsed = await adapter.call(lm, signature, demos, values, { ...context, predictId });
    signal?.throwIfAborted();
    const output = await signature.validateOutputs(parsed);
    signal?.throwIfAborted();
    return new Prediction<SignatureOutput<typeof signature.outputFields>>(output);
  }
  return {
    name: "Predict",
    forward,
    meta: { signature: signatureLabel(signature) },
    properties: {
      signature,
      predictId
    }
  };
});
