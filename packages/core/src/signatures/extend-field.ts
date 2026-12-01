import type { Schema, StandardSchema } from "./schema";
import type { SignatureInput, SignatureOutput, SignatureShape } from "./signature";
import { checkFields, extendObjectDescription, fieldTable, objectValue } from "../adapters/format";
import { schema, SignatureValidationError } from "./schema";
import { extendSchemaFields } from "./schema-fields";

export type ExtendedFields<O extends SignatureShape, Name extends string, T, Input = T> = StandardSchema<
  SignatureInput<O> & Record<Name, Input>,
  SignatureOutput<O> & Record<Name, T>
>;

export function extendField<O extends SignatureShape, Name extends string, T, Input>(
  base: O,
  validateBase: (value: unknown) => Promise<SignatureOutput<O>>,
  side: "input" | "output",
  prepend: boolean,
  name: Name,
  field: Schema<T, Input>,
  refine?: (value: T) => string | undefined,
): ExtendedFields<O, Name, T, Input> {
  if (!name.trim()) {
    throw new TypeError("Field name must not be empty");
  }
  if (Object.hasOwn(fieldTable(base) ?? {}, name)) {
    throw new TypeError(`The ${side} field ${JSON.stringify(name)} is reserved`);
  }

  const protocol = field["~standard"];
  const describe = (direction: "input" | "output") => extendObjectDescription(
    base,
    name,
    protocol.jsonSchema[direction]({ target: "draft-2020-12" }),
    direction,
    prepend
  );
  const result = schema.custom<SignatureInput<O> & Record<Name, Input>, SignatureOutput<O> & Record<Name, T>>({
    jsonSchema: { input: () => describe("input"), output: () => describe("output") },
    async validate(value) {
      try {
        const { [name]: extra, ...baseValue } = objectValue(value);
        const result = protocol.validate(extra);
        if (result.issues) {
          return { issues: result.issues.map((issue) => ({ ...issue, path: [name, ...issue.path ?? []] })) };
        }
        const message = refine?.(result.value);
        if (message) {
          return { issues: [{ path: [name], message }] };
        }
        checkFields(base, baseValue, side);
        const output = objectValue(await validateBase(baseValue));
        if (Object.hasOwn(output, name)) {
          return { issues: [{ path: [name], message: `The ${side} field is reserved` }] };
        }
        const extended = prepend ? { [name]: result.value, ...output } : { ...output, [name]: result.value };
        return { value: extended as SignatureOutput<O> & Record<Name, T> };
      } catch (error) {
        if (error instanceof SignatureValidationError) {
          return { issues: error.issues };
        }
        if (error instanceof TypeError) {
          return { issues: [{ message: error.message }] };
        }
        throw error;
      }
    }
  });
  extendSchemaFields(result, base, [name, field], prepend);
  return result;
}
