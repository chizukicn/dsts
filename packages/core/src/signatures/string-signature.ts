import type { Schema } from "./schema";
import { Code } from "../primitives/code";
import { History } from "../primitives/history";
import { Image } from "../primitives/image";
import { ToolCalls, Tools } from "../primitives/tool";
import { schema } from "./schema";

const fieldTypes = {
  string: schema.string,
  str: schema.string,
  number: schema.number,
  float: schema.number,
  boolean: schema.boolean,
  bool: schema.boolean,
  Code: () => schema.type(Code),
  History: () => schema.type(History),
  Image: () => schema.type(Image),
  ToolCalls: () => schema.type(ToolCalls),
  Tools: () => schema.type(Tools)
};

type FieldType = keyof typeof fieldTypes;
type Primitive = string | number | boolean;
type Space = " " | "\t" | "\r" | "\n";
type Trim<S extends string> = S extends `${Space}${infer Rest}` ? Trim<Rest>
  : S extends `${infer Rest}${Space}` ? Trim<Rest> : S;
type SplitFields<S extends string> = S extends `${infer First},${infer Rest}` ? First | SplitFields<Rest> : S;
type FieldName<S extends string> = Trim<S extends `${infer Name}:${string}` ? Name : S>;
type FieldValue<S extends string> = S extends `${string}:${infer Type}`
  ? Trim<Type> extends FieldType
    // Bind both Schema params — `Schema<infer V>` alone collapses via `Input = T` and
    // drops class types whose input wire type differs from the instance (e.g. Image).
    ? ReturnType<(typeof fieldTypes)[Trim<Type>]> extends Schema<infer Value, infer _Input> ? Value : never
    : never
  : string;

type ParsedFields<S extends string> = {
  [F in SplitFields<S> as FieldName<F> extends "" ? never : FieldName<F>]: FieldValue<F>
} extends infer Fields ? { [K in keyof Fields]: Fields[K] } : never;

export type InlineInputs<S extends string> = S extends `${infer Input}->${string}`
  ? ParsedFields<Trim<Input>>
  : Record<string, Primitive>;
export type InlineOutputs<S extends string> = S extends `${string}->${infer Output}`
  ? ParsedFields<Trim<Output>>
  : Record<string, Primitive>;

export function parseSignature(definition: string) {
  const sides = definition.split("->");
  if (sides.length !== 2 || !sides[1].trim()) {
    throw new SyntaxError("Expected a signature in the form \"inputs -> outputs\"");
  }

  const seen = new Set<string>();
  function parseFields(side: string) {
    const entries = side.trim()
      ? side.split(",").map((field) => {
          const match = /^\s*([A-Z_$][\w$]*)\s*(?::\s*([A-Z]+)\s*)?$/i.exec(field);
          if (!match) {
            throw new SyntaxError(`Invalid signature field ${JSON.stringify(field.trim())}`);
          }
          const [, name, type = "string"] = match;
          if (seen.has(name)) {
            throw new SyntaxError(`Duplicate signature field "${name}"`);
          }
          if (!Object.hasOwn(fieldTypes, type)) {
            throw new SyntaxError(`Unsupported signature type "${type}" for field "${name}"`);
          }
          seen.add(name);
          return [name, fieldTypes[type as FieldType]()] as const;
        })
      : [];
    return schema.object(Object.fromEntries(entries));
  }

  return { inputFields: parseFields(sides[0]), outputFields: parseFields(sides[1]) };
}
