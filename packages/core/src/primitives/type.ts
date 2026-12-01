import type { Schema } from "../signatures/schema";
import { schema } from "../signatures/schema";

export const typeSchema = Symbol("dsts.typeSchema");
/** Per-instance format hook used by plain `defineType` values. */
const formatValue = Symbol("dsts.formatValue");
/** Class-level format/parse protocol installed by `defineClassType`. */
const classType = Symbol("dsts.classType");

export interface TypeOptions {
  readonly description?: string;
}

export interface TypeDefinition<Input = unknown, Value extends object = object, Options extends TypeOptions = never> {
  readonly [typeSchema]: (options?: Options) => Schema<Value, Input>;
}

export type AdapterContent
  = | { readonly type: "text"; readonly text: string }
    | { readonly type: "image"; readonly url: string }
    | { readonly type: "json"; readonly value: unknown };

interface ClassTypeProtocol<Instance extends object = object, Raw = unknown, Options extends TypeOptions = TypeOptions> {
  readonly format: (value: Instance) => AdapterContent;
  readonly parse: (value: Raw, options: Options) => Instance;
}

function attachFormatValue<Value extends object>(value: Value, format: (value: Value) => AdapterContent): Value {
  Object.defineProperty(value, formatValue, { value: () => format(value) });
  return value;
}

function typeSchemaFor<Raw, Input, Value extends object, Options extends TypeOptions>(
  definition: {
    readonly schema: Schema<Raw, Input>;
    readonly parse: (value: Raw, options: Options) => Value;
    readonly format: (value: Value) => AdapterContent;
  },
  preserveInstance: boolean,
): (options?: Options) => Schema<Value, Input> {
  const protocol = definition.schema["~standard"];
  return (options?: Options): Schema<Value, Input> => {
    const settings = { ...options } as Options;
    const describe = (direction: "input" | "output") => {
      const json = protocol.jsonSchema[direction]({ target: "draft-2020-12" });
      const description = settings.description;
      return description === undefined ? json : { ...json, description };
    };
    return schema.custom<Input, Value>({
      validate(value) {
        const raw = protocol.validate(value);
        if (raw.issues) {
          return raw;
        }
        try {
          const parsed = definition.parse(raw.value, settings);
          if (preserveInstance) {
            // Class instances resolve format via the constructor protocol.
            return { value: parsed };
          }
          const value = Array.isArray(parsed) ? [...parsed] as unknown as Value : { ...parsed };
          return { value: attachFormatValue(value, definition.format) };
        } catch (error) {
          return { issues: [{ message: error instanceof Error ? error.message : "Invalid custom field value" }] };
        }
      },
      jsonSchema: { input: () => describe("input"), output: () => describe("output") }
    });
  };
}

export function defineType<Raw, Input, Value extends object, Options extends TypeOptions = TypeOptions>(definition: {
  readonly schema: Schema<Raw, Input>;
  readonly parse: (value: Raw, options: Options) => Value;
  readonly format: (value: Value) => AdapterContent;
}): TypeDefinition<Input, Value, Options> {
  return Object.freeze({
    [typeSchema]: typeSchemaFor(definition, false)
  });
}

/**
 * Attach a field-type schema to a class so the same value is:
 * - constructable (`new Class(...)`) with methods on the prototype
 * - a `TypeDefinition` usable directly in signatures / `schema.object`
 * - formattable whenever `instanceof Class` (format lives on the class, not only on
 *   values that previously passed schema validation)
 */
export function defineClassType<
  Instance extends object,
  Raw,
  Input,
  C extends abstract new (...args: never[]) => Instance,
  Options extends TypeOptions = TypeOptions,
>(
  Class: C,
  definition: {
    readonly schema: Schema<Raw, Input>;
    readonly parse: (value: Raw, options: Options) => Instance;
    readonly format: (value: Instance) => AdapterContent;
  },
): C & TypeDefinition<Input, Instance, Options> {
  const protocol: ClassTypeProtocol<Instance, Raw, Options> = {
    format: definition.format,
    parse: definition.parse
  };
  Object.defineProperty(Class, classType, { value: protocol });
  Object.defineProperty(Class, typeSchema, {
    value: typeSchemaFor(definition, true)
  });
  return Class as C & TypeDefinition<Input, Instance, Options>;
}

/** True when this constructor was registered with `defineClassType`. */
export function isClassType(value: unknown): value is abstract new (...args: never[]) => object {
  return typeof value === "function" && classType in value;
}

/** Class-level format/parse for a `defineClassType` constructor, if present. */
export function getClassTypeProtocol<Instance extends object = object>(
  Class: unknown,
): ClassTypeProtocol<Instance> | undefined {
  if (!isClassType(Class)) {
    return undefined;
  }
  return (Class as unknown as { [classType]: ClassTypeProtocol<Instance> })[classType];
}

/**
 * Resolve adapter content for a value.
 * - `defineClassType` instances: format via the class protocol (`instanceof` / constructor)
 * - plain `defineType` values: format via the per-instance hook attached at validate time
 */
export function getAdapterContent(value: unknown): AdapterContent | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const protocol = getClassTypeProtocol(value.constructor);
  if (protocol) {
    return protocol.format(value);
  }
  if (formatValue in value && typeof value[formatValue] === "function") {
    return (value as { [formatValue]: () => AdapterContent })[formatValue]();
  }
}
