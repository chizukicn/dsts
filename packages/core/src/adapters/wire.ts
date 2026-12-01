import type { Example } from "../primitives/example";
import type { Signature, SignatureInput, SignatureOutput, SignatureShape } from "../signatures/signature";
import { schema } from "../signatures/schema";
import { getSchemaFields, setSchemaFields } from "../signatures/schema-fields";
import { describeShape, objectValue } from "./format";

function omit(value: unknown, fields: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(objectValue(value)).filter(([name]) => !fields.includes(name)));
}

function omitShape(shape: SignatureShape, fields: readonly string[]): SignatureShape {
  if (!fields.length) {
    return shape;
  }
  const description = describeShape(shape, "input") ?? describeShape(shape, "output");
  const original = description ? objectValue(JSON.parse(description)) : {};
  const omitted = {
    ...original,
    properties: original.properties ? omit(original.properties, fields) : {},
    required: Array.isArray(original.required)
      ? original.required.filter((name: unknown) => typeof name === "string" && !fields.includes(name))
      : []
  };
  const result = schema.custom({
    validate: (value) => ({ value }),
    jsonSchema: {
      input: () => omitted,
      output: () => omitted
    }
  });
  // Keep tracked field types (e.g. History) so prompt labels stay accurate.
  const tracked = getSchemaFields(shape);
  if (tracked?.length) {
    setSchemaFields(result, tracked.filter(([name]) => !fields.includes(name)));
  }
  return result;
}

/** Drop prototype fields that the adapter will satisfy natively (or via request extras). */
export function withoutWireFields<I extends SignatureShape, O extends SignatureShape>(
  signature: Signature<I, O>,
  demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[],
  options: { readonly inputs?: readonly string[]; readonly outputs?: readonly string[] },
): { signature: Signature<I, O>; demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[] } {
  const inputs = options.inputs ?? [];
  const outputs = options.outputs ?? [];
  return {
    signature: signature.with({
      inputFields: (inputs.length ? omitShape(signature.inputFields, inputs) : signature.inputFields) as I,
      outputFields: (outputs.length ? omitShape(signature.outputFields, outputs) : signature.outputFields) as O
    }),
    demos: demos.map(({ inputs: demoInputs, labels }) => ({
      inputs: inputs.length ? omit(demoInputs, inputs) as SignatureOutput<I> : demoInputs,
      labels: outputs.length ? omit(labels, outputs) as SignatureInput<O> : labels
    }))
  };
}
