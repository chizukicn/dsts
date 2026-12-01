import type { TypeDefinition, TypeOptions } from "../primitives/type";
import { typeSchema } from "../primitives/type";
import { inheritSchemaType, setSchemaFields, setSchemaType } from "./schema-fields";

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

type ValidationResult<Output>
  = | { readonly value: Output; readonly issues?: undefined }
    | { readonly issues: readonly StandardSchemaIssue[] };

export interface StandardSchema<Input = unknown, Output = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
    readonly validate: (value: unknown) => ValidationResult<Output> | Promise<ValidationResult<Output>>;
  };
}

type JSONSchemaConverter = (options: { target: "draft-2020-12" }) => Record<string, unknown>;

export interface Schema<T, Input = T> {
  "optional": () => Schema<T | undefined, Input | undefined> & OptionalField;
  readonly "~standard": Omit<StandardSchema<Input, T>["~standard"], "validate"> & {
    readonly validate: (value: unknown) => ValidationResult<T>;
    readonly jsonSchema: {
      readonly input: JSONSchemaConverter;
      readonly output: JSONSchemaConverter;
    };
  };
}

interface SchemaOptions<Input, Output> {
  readonly validate: StandardSchema<Input, Output>["~standard"]["validate"];
  readonly jsonSchema?: {
    readonly input: JSONSchemaConverter;
    readonly output?: JSONSchemaConverter;
  };
}

function createStandardSchema<Input, Output = Input>(options: Pick<Schema<Output, Input>["~standard"], "validate" | "jsonSchema">): Schema<Output, Input>;
function createStandardSchema<Input, Output = Input>(options: SchemaOptions<Input, Output>): StandardSchema<Input, Output>;
function createStandardSchema<Input, Output = Input>(options: SchemaOptions<Input, Output>): StandardSchema<Input, Output> {
  const protocol = { version: 1 as const, vendor: "dsts", ...options };
  if (!options.jsonSchema?.output) {
    return { "~standard": protocol };
  }
  const result = {
    "~standard": protocol,
    optional(this: Schema<Output, Input>) {
      return optional(this);
    }
  };
  return result;
}

export class SignatureValidationError extends TypeError {
  constructor(
    readonly side: "input" | "output",
    readonly issues: readonly StandardSchemaIssue[],
  ) {
    super(`Invalid signature ${side}: ${issues.map((issue) => issue.message).join("; ")}`);
    this.name = "SignatureValidationError";
  }
}

type Shape = Readonly<Record<string, Schema<unknown> | TypeDefinition>>;
type ResolvedSchema<S> = S extends TypeDefinition ? ReturnType<S[typeof typeSchema]> : S;

function isTypeDefinition(value: Schema<unknown> | TypeDefinition): value is TypeDefinition {
  return typeSchema in value;
}

function customType<Input, Value extends object, Options extends TypeOptions>(
  definition: TypeDefinition<Input, Value, Options>,
  options?: NoInfer<Options>,
): Schema<Value, Input> {
  const result = definition[typeSchema](options);
  setSchemaType(result, definition);
  return result;
}

type Direction = "input" | "output";
type ValueOf<S, D extends Direction> = S extends Schema<infer Output, infer Input> ? { input: Input; output: Output }[D] : never;
export type Infer<S extends Schema<unknown> | TypeDefinition> = ValueOf<ResolvedSchema<S>, "output">;

const optionalField = Symbol("dsts.optional");
interface OptionalField { readonly [optionalField]: true }

type ShapeValue<S extends Shape, D extends Direction> = ({
  -readonly [K in keyof S as ResolvedSchema<S[K]> extends OptionalField ? never : K]: ValueOf<ResolvedSchema<S[K]>, D>;
} & {
  -readonly [K in keyof S as ResolvedSchema<S[K]> extends OptionalField ? K : never]?: ValueOf<ResolvedSchema<S[K]>, D>;
}) extends infer Value ? { [K in keyof Value]: Value[K] } : never;

function makeSchema<T, Input = T>(
  validate: (value: unknown) => ValidationResult<T>,
  json: (direction: "input" | "output") => Record<string, unknown>,
  description?: string,
): Schema<T, Input> {
  const toJSON = (direction: "input" | "output") => description === undefined
    ? json(direction)
    : { ...json(direction), description };
  return createStandardSchema<Input, T>({
    validate,
    jsonSchema: { input: () => toJSON("input"), output: () => toJSON("output") }
  });
}

function scalar<T>(type: string, check: (value: unknown) => value is T, description?: string): Schema<T> {
  return makeSchema<T>(
    (value) => check(value) ? { value } : { issues: [{ message: `Expected ${type}` }] },
    () => ({ type }),
    description
  );
}

function array<T, Input>(item: Schema<T, Input>, description?: string): Schema<T[], Input[]> {
  return makeSchema<T[], Input[]>((value) => {
    if (!Array.isArray(value)) {
      return { issues: [{ message: "Expected array" }] };
    }
    const items: T[] = [];
    const issues: StandardSchemaIssue[] = [];
    for (let index = 0; index < value.length; index++) {
      const result = item["~standard"].validate(value[index]);
      if (result.issues) {
        issues.push(...result.issues.map((issue) => ({ ...issue, path: [index, ...issue.path ?? []] })));
      } else {
        items.push(result.value);
      }
    }
    return issues.length ? { issues } : { value: items };
  }, (direction) => ({ type: "array", items: item["~standard"].jsonSchema[direction]({ target: "draft-2020-12" }) }), description);
}

function object<const S extends Shape>(shape: S, description?: string): Schema<ShapeValue<S, "output">, ShapeValue<S, "input">> {
  const fields = Object.entries(shape).map(([key, field]) => [
    key,
    isTypeDefinition(field) ? customType(field) : field
  ] as const);
  const keys = new Set(fields.map(([key]) => key));
  const result = makeSchema<ShapeValue<S, "output">, ShapeValue<S, "input">>((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { issues: [{ message: "Expected object" }] };
    }
    const input = value as Record<string, unknown>;
    const issues: StandardSchemaIssue[] = Object.keys(input)
      .filter((key) => !keys.has(key))
      .map((key) => ({ path: [key], message: "Unexpected field" }));
    const entries: [string, unknown][] = [];
    for (const [key, field] of fields) {
      if (!Object.hasOwn(input, key)) {
        if (!(optionalField in field)) {
          issues.push({ path: [key], message: "Required field" });
        }
        continue;
      }
      const result = field["~standard"].validate(input[key]);
      if (result.issues) {
        issues.push(...result.issues.map((issue) => ({ ...issue, path: [key, ...issue.path ?? []] })));
      } else {
        entries.push([key, result.value]);
      }
    }
    return issues.length ? { issues } : { value: Object.fromEntries(entries) as ShapeValue<S, "output"> };
  }, (direction) => ({
    type: "object",
    properties: Object.fromEntries(fields.map(([key, field]) => [key, field["~standard"].jsonSchema[direction]({ target: "draft-2020-12" })])),
    required: fields.filter(([, field]) => !(optionalField in field)).map(([key]) => key),
    additionalProperties: false
  }), description);
  setSchemaFields(result, fields);
  return result;
}

type Literal = string | number | boolean | null;

function assertJSONLiteral(value: Literal): void {
  if (value !== null && typeof value !== "string" && typeof value !== "boolean"
    && !(typeof value === "number" && Number.isFinite(value))) {
    throw new TypeError("Expected a JSON literal");
  }
}

type EnumObject = Readonly<Record<string, string | number>>;

function allowedValues<T extends Literal>(values: readonly T[], kind: "literal" | "enum", description?: string): Schema<T> {
  if (!values.length) {
    throw new TypeError(`Expected at least one ${kind} value`);
  }
  for (const value of values) {
    assertJSONLiteral(value);
  }
  const allowed = new Set<unknown>(values);
  const first = values[0];
  const message = allowed.size === 1
    ? `Expected ${JSON.stringify(first)}`
    : `Expected one of ${JSON.stringify([...allowed])}`;
  return makeSchema<T>(
    (value) => allowed.has(value) ? { value: value as T } : { issues: [{ message }] },
    () => kind === "literal" && allowed.size === 1 ? { const: first } : { enum: [...allowed] },
    description
  );
}

function literal<const T extends Literal>(value: T, description?: string): Schema<T>;
function literal<const Values extends readonly [Literal, ...Literal[]]>(values: Values, description?: string): Schema<Values[number]>;
function literal(value: Literal | readonly Literal[], description?: string): Schema<Literal> {
  return allowedValues(Array.isArray(value) ? value : [value as Literal], "literal", description);
}

function enumeration<const Values extends readonly [string, ...string[]]>(values: Values, description?: string): Schema<Values[number]>;
function enumeration<const Values extends EnumObject>(values: Values, description?: string): Schema<Values[keyof Values]>;
function enumeration(values: readonly string[] | EnumObject, description?: string): Schema<string | number> {
  if (Array.isArray(values)) {
    if (values.some((value) => typeof value !== "string")) {
      throw new TypeError("Expected an enum string list. Use schema.literal() for other literal lists.");
    }
    return allowedValues(values, "enum", description);
  }
  const members = values as EnumObject;
  const entries = Object.entries(members).flatMap(([key, value]) => {
    const numericKey = Number(key);
    // Numeric TypeScript enums emit a reverse entry, e.g. { 0: "Draft", Draft: 0 }.
    if (typeof value === "string" && String(numericKey) === key
      && Object.hasOwn(members, value) && members[value] === numericKey) {
      return [];
    }
    if (typeof value !== "string" && typeof value !== "number") {
      throw new TypeError("Expected an enum member to be a string or number");
    }
    return [value];
  });
  return allowedValues(entries, "enum", description);
}

function optional<T, Input>(inner: Schema<T, Input>, description?: string): Schema<T | undefined, Input | undefined> & OptionalField {
  const result = {
    ...makeSchema<T | undefined, Input | undefined>(
      (value) => value === undefined ? { value } : inner["~standard"].validate(value),
      (direction) => inner["~standard"].jsonSchema[direction]({ target: "draft-2020-12" }),
      description
    ),
    [optionalField]: true as const
  };
  inheritSchemaType(result, inner);
  return result;
}

function union<const Members extends readonly [Schema<unknown>, ...Schema<unknown>[]]>(
  members: Members,
  description?: string,
): Schema<ValueOf<Members[number], "output">, ValueOf<Members[number], "input">> {
  const alternatives = [...members];
  if (!alternatives.length) {
    throw new TypeError("Expected at least one union schema");
  }
  type Output = ValueOf<Members[number], "output">;
  return makeSchema<Output, ValueOf<Members[number], "input">>((value) => {
    for (const member of alternatives) {
      const result = member["~standard"].validate(value);
      if (!result.issues) {
        return { value: result.value as Output };
      }
    }
    return { issues: [{ message: "Value did not match any union member" }] };
  }, (direction) => ({
    anyOf: alternatives.map((member) => member["~standard"].jsonSchema[direction]({ target: "draft-2020-12" }))
  }), description);
}

type TupleValues<Items extends readonly Schema<unknown>[], D extends Direction> = {
  -readonly [K in keyof Items]: ValueOf<Items[K], D>;
};

function tuple<const Items extends readonly Schema<unknown>[]>(
  items: Items,
  description?: string,
): Schema<TupleValues<Items, "output">, TupleValues<Items, "input">> {
  const fields = [...items];
  type Output = TupleValues<Items, "output">;
  return makeSchema<Output, TupleValues<Items, "input">>((value) => {
    if (!Array.isArray(value) || value.length !== fields.length) {
      return { issues: [{ message: `Expected a tuple of length ${fields.length}` }] };
    }
    const parsed: unknown[] = [];
    const issues: StandardSchemaIssue[] = [];
    for (const [index, field] of fields.entries()) {
      const result = field["~standard"].validate(value[index]);
      if (result.issues) {
        issues.push(...result.issues.map((issue) => ({ ...issue, path: [index, ...issue.path ?? []] })));
      } else {
        parsed.push(result.value);
      }
    }
    return issues.length ? { issues } : { value: parsed as Output };
  }, (direction) => ({
    type: "array",
    ...(fields.length ? { prefixItems: fields.map((field) => field["~standard"].jsonSchema[direction]({ target: "draft-2020-12" })) } : {}),
    minItems: fields.length,
    maxItems: fields.length
  }), description);
}

function record<T, Input>(field: Schema<T, Input>, description?: string): Schema<Record<string, T>, Record<string, Input>> {
  return makeSchema<Record<string, T>, Record<string, Input>>((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      return { issues: [{ message: "Expected a record" }] };
    }
    const pairs: [string, T][] = [];
    const issues: StandardSchemaIssue[] = [];
    for (const [key, entry] of Object.entries(value)) {
      const result = field["~standard"].validate(entry);
      if (result.issues) {
        issues.push(...result.issues.map((issue) => ({ ...issue, path: [key, ...issue.path ?? []] })));
      } else {
        pairs.push([key, result.value]);
      }
    }
    return issues.length ? { issues } : { value: Object.fromEntries(pairs) };
  }, (direction) => ({
    type: "object",
    additionalProperties: field["~standard"].jsonSchema[direction]({ target: "draft-2020-12" })
  }), description);
}

export const schema = Object.freeze({
  unknown: (description?: string) => makeSchema<unknown>((value) => ({ value }), () => ({}), description),
  null: (description?: string) => literal(null, description),
  optional,
  union,
  tuple,
  record,
  any: (description?: string) => makeSchema<any>((value) => ({ value }), () => ({}), description),
  literal,
  enum: enumeration,
  string: (description?: string) => scalar("string", (value) => typeof value === "string", description),
  number: (description?: string) => scalar("number", (value): value is number => typeof value === "number" && Number.isFinite(value), description),
  boolean: (description?: string) => scalar("boolean", (value) => typeof value === "boolean", description),
  array,
  custom: createStandardSchema,
  type: customType,
  object
});
