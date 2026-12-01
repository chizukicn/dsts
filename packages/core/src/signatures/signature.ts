import type { TypeDefinition } from "../primitives/type";
import type { ExtendedFields } from "./extend-field";
import type { Schema, StandardSchema } from "./schema";
import type { InlineInputs, InlineOutputs } from "./string-signature";
import { defaultInstructions } from "../adapters/format";
import { typeSchema } from "../primitives/type";
import { extendField } from "./extend-field";
import { schema, SignatureValidationError } from "./schema";
import { parseSignature } from "./string-signature";

type FieldSchema<T, Input> = Schema<T, Input> | TypeDefinition<Input, T & object>;

function resolveFieldSchema<T, Input>(field: FieldSchema<T, Input>): Schema<T, Input> {
  return typeSchema in field ? schema.type(field) as Schema<T, Input> : field;
}

export interface FieldTypes {
  string: string;
  number: number;
  boolean: boolean;
}

export interface Field {
  readonly type: keyof FieldTypes;
  readonly description?: string;
}

export type Fields = Readonly<Record<string, Field>>;

export type FieldValues<F extends Fields> = {
  -readonly [K in keyof F]: FieldTypes[F[K]["type"]]
};

export type SignatureShape = Fields | StandardSchema;

export type SignatureInput<S extends SignatureShape>
  = S extends StandardSchema<infer Input, unknown> ? Input : S extends Fields ? FieldValues<S> : never;

export type SignatureOutput<S extends SignatureShape>
  = S extends StandardSchema<unknown, infer Output> ? Output : S extends Fields ? FieldValues<S> : never;

function isStandardSchema(shape: SignatureShape): shape is StandardSchema {
  const protocol = shape["~standard"];
  return protocol !== undefined
    && "version" in protocol && protocol.version === 1
    && "validate" in protocol && typeof protocol.validate === "function";
}

function snapshot<S extends SignatureShape>(shape: S): S {
  return isStandardSchema(shape) ? shape : Object.freeze({ ...shape }) as S;
}

async function validate<S extends SignatureShape>(
  shape: S,
  value: unknown,
  side: "input" | "output",
): Promise<SignatureOutput<S>> {
  if (!isStandardSchema(shape)) {
    return value as SignatureOutput<S>;
  }
  const result = await shape["~standard"].validate(value);
  if (result.issues) {
    throw new SignatureValidationError(side, result.issues);
  }
  return result.value as SignatureOutput<S>;
}

export interface SignatureDefinition<I extends SignatureShape, O extends SignatureShape> {
  readonly instructions?: string;
  readonly inputFields: I;
  readonly outputFields: O;
}

interface FieldOptions<T> {
  readonly position?: "start" | "end";
  readonly refine?: (value: T) => string | undefined;
}

export type SchemaSignature<Input, Output> = Signature<Schema<Input>, Schema<Output>>;

type SignatureInstance<I extends SignatureShape, O extends SignatureShape>
  = [I, O, Schema<SignatureInput<I>>, Schema<SignatureOutput<O>>] extends
  [Schema<SignatureInput<I>>, Schema<SignatureOutput<O>>, I, O]
    ? SchemaSignature<SignatureInput<I>, SignatureOutput<O>>
    : Signature<I, O>;

/** Accept either a typed Signature or a string shorthand (e.g. `"question -> answer"`). */
export type SignatureArg = string | Signature<any, any>;

export type ResolveSignature<S extends SignatureArg>
  = S extends Signature<infer I, infer O> ? Signature<I, O>
    : S extends string ? SchemaSignature<InlineInputs<S>, InlineOutputs<S>>
      : never;

export type ResolveSignatureInput<S extends SignatureArg>
  = ResolveSignature<S> extends Signature<infer I, SignatureShape> ? I : never;

export type ResolveSignatureOutput<S extends SignatureArg>
  = ResolveSignature<S> extends Signature<SignatureShape, infer O> ? O : never;

export class Signature<const I extends SignatureShape, const O extends SignatureShape> {
  readonly instructions: string;
  readonly inputFields: I;
  readonly outputFields: O;

  static with<const S extends string>(definition: S): SchemaSignature<InlineInputs<S>, InlineOutputs<S>>;
  static with<const I extends SignatureShape, const O extends SignatureShape>(
    definition: SignatureDefinition<I, O>,
  ): SignatureInstance<I, O>;
  static with(definition: string | SignatureDefinition<SignatureShape, SignatureShape>) {
    return new Signature(typeof definition === "string" ? parseSignature(definition) : definition);
  }

  private constructor(definition: SignatureDefinition<I, O>) {
    const { inputFields, outputFields } = definition;
    if (!isStandardSchema(inputFields) && !isStandardSchema(outputFields)) {
      for (const name of Object.keys(inputFields)) {
        if (Object.hasOwn(outputFields, name)) {
          throw new TypeError(`Signature field "${name}" is both an input and an output`);
        }
      }
    }
    this.inputFields = snapshot(inputFields);
    this.outputFields = snapshot(outputFields);
    this.instructions = definition.instructions ?? defaultInstructions(this.inputFields, this.outputFields);
  }

  with<const NextInput extends SignatureShape, const NextOutput extends SignatureShape>(
    changes: SignatureDefinition<NextInput, NextOutput>,
  ): Signature<NextInput, NextOutput>;
  with<const NextInput extends SignatureShape>(
    changes: { instructions?: string; inputFields: NextInput; outputFields?: undefined },
  ): Signature<NextInput, O>;
  with<const NextOutput extends SignatureShape>(
    changes: { instructions?: string; inputFields?: undefined; outputFields: NextOutput },
  ): Signature<I, NextOutput>;
  with(changes: { instructions?: string; inputFields?: undefined; outputFields?: undefined }): SignatureInstance<I, O>;
  with(changes: Partial<SignatureDefinition<SignatureShape, SignatureShape>>) {
    return Signature.with({
      instructions: changes.instructions ?? this.instructions,
      inputFields: changes.inputFields ?? this.inputFields,
      outputFields: changes.outputFields ?? this.outputFields
    });
  }

  addInputField<const Name extends string, T, Input>(
    name: Name,
    field: FieldSchema<T, Input>,
    options?: FieldOptions<T>,
  ): Signature<ExtendedFields<I, Name, T, Input>, O> {
    return this.with({ inputFields: extendField(
      this.inputFields,
      (value) => validate(this.inputFields, value, "input"),
      "input",
      options?.position === "start",
      name,
      resolveFieldSchema(field),
      options?.refine
    ) });
  }

  addOutputField<const Name extends string, T, Input>(
    name: Name,
    field: FieldSchema<T, Input>,
    options?: FieldOptions<T>,
  ): Signature<I, ExtendedFields<O, Name, T, Input>> {
    return this.with({ outputFields: extendField(
      this.outputFields,
      (value) => this.validateOutputs(value),
      "output",
      options?.position === "start",
      name,
      resolveFieldSchema(field),
      options?.refine
    ) });
  }

  validateInputs(inputs: SignatureInput<I>): Promise<SignatureOutput<I>> {
    return validate(this.inputFields, inputs, "input");
  }

  validateOutputs(outputs: unknown): Promise<SignatureOutput<O>> {
    return validate(this.outputFields, outputs, "output");
  }
}

export function resolveSignature<const S extends SignatureArg>(signature: S): ResolveSignature<S> {
  return (typeof signature === "string" ? Signature.with(signature) : signature) as ResolveSignature<S>;
}
