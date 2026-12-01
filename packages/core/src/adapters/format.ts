import type { Message } from "../clients/lm";
import type { TypeDefinition } from "../primitives/type";
import type { Fields, SignatureShape } from "../signatures/signature";
import { History } from "../primitives/history";
import { Reasoning } from "../primitives/reasoning";
import { ToolCalls } from "../primitives/tool";
import { getAdapterContent } from "../primitives/type";
import { getSchemaFields, getSchemaType } from "../signatures/schema-fields";

export interface ShapeField {
  readonly name: string;
  readonly typeName: string;
  readonly description: string;
  readonly roleHint: string;
  readonly jsonSchema: Record<string, unknown>;
  readonly typeDefinition?: TypeDefinition;
}

function jsonSchemaOf(shape: SignatureShape, direction: "input" | "output"): Record<string, unknown> | undefined {
  const protocol = shape["~standard"] as {
    jsonSchema?: Record<typeof direction, (options: { target: "draft-2020-12" }) => unknown>;
  } | undefined;
  try {
    const schema = protocol?.jsonSchema?.[direction]({ target: "draft-2020-12" });
    return schema && typeof schema === "object" && !Array.isArray(schema)
      ? schema as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

/** Map JSON Schema to an English field type label. */
function fieldTypeName(schema: Record<string, unknown>): string {
  if (typeof schema.const === "string" || typeof schema.const === "number" || typeof schema.const === "boolean") {
    return JSON.stringify(schema.const);
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  }
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf
      .map((entry) => fieldTypeName(entry && typeof entry === "object" && !Array.isArray(entry) ? entry as Record<string, unknown> : {}))
      .join(" | ");
  }
  switch (schema.type) {
    case "string":
      return "string";
    case "integer":
      return "integer";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "array": {
      const items = schema.items && typeof schema.items === "object" && !Array.isArray(schema.items)
        ? fieldTypeName(schema.items as Record<string, unknown>)
        : "any";
      return items === "any" ? "array" : `array of ${items}`;
    }
    case "object": {
      if (schema.additionalProperties && typeof schema.additionalProperties === "object" && !Array.isArray(schema.additionalProperties)) {
        return `object of ${fieldTypeName(schema.additionalProperties as Record<string, unknown>)}`;
      }
      return "object";
    }
    default:
      return typeof schema.type === "string" ? schema.type : "any";
  }
}

function fieldFromJson(
  name: string,
  schema: Record<string, unknown>,
  typeDefinition?: TypeDefinition,
): ShapeField {
  const description = typeof schema.description === "string" && schema.description !== `\${${name}}`
    ? schema.description
    : "";
  return {
    name,
    typeName: typeDefinition === Reasoning
      ? "string"
      : typeDefinition === History
        ? "History"
        : fieldTypeName(schema),
    description,
    roleHint: translateFieldType(name, schema, typeDefinition),
    jsonSchema: schema,
    typeDefinition
  };
}

function translateFieldType(
  name: string,
  schema: Record<string, unknown>,
  typeDefinition?: TypeDefinition,
): string {
  if (typeDefinition === Reasoning || typeDefinition === History || schema.type === "string") {
    return `{${name}}`;
  }
  let note = "";
  if (schema.type === "boolean") {
    note = "must be true or false";
  } else if (schema.type === "integer" || schema.type === "number") {
    note = `must be a single ${schema.type} value`;
  } else if (Array.isArray(schema.enum)) {
    note = `must be one of: ${schema.enum.map(String).join("; ")}`;
  } else if ("const" in schema) {
    note = `must exactly match (no extra characters) one of: ${String(schema.const)}`;
  } else {
    note = `must adhere to the JSON schema: ${JSON.stringify(schema)}`;
  }
  return note ? `{${name}}${" ".repeat(8)}# note: the value you produce ${note}` : `{${name}}`;
}

export function shapeFields(shape: SignatureShape, direction: "input" | "output" = "output"): ShapeField[] {
  const table = fieldTable(shape);
  if (table) {
    return Object.entries(table).map(([name, field]) => fieldFromJson(name, {
      type: field.type,
      ...(field.description ? { description: field.description } : {})
    }));
  }

  const tracked = getSchemaFields(shape);
  if (tracked?.length) {
    return tracked.map(([name, field]) => {
      const protocol = (field as { "~standard"?: { jsonSchema?: Record<"input" | "output", (options: { target: "draft-2020-12" }) => unknown> } })["~standard"];
      let schema: Record<string, unknown> = {};
      try {
        const json = protocol?.jsonSchema?.[direction]({ target: "draft-2020-12" });
        if (json && typeof json === "object" && !Array.isArray(json)) {
          schema = json as Record<string, unknown>;
        }
      } catch {
        // Some transformations cannot be represented as JSON Schema.
      }
      return fieldFromJson(name, schema, getSchemaType(field));
    });
  }

  const root = jsonSchemaOf(shape, direction);
  const properties = root?.properties && typeof root.properties === "object" && !Array.isArray(root.properties)
    ? root.properties as Record<string, unknown>
    : undefined;
  if (!properties) {
    return [];
  }
  return Object.entries(properties).map(([name, value]) => fieldFromJson(
    name,
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
  ));
}

export function shapeFieldNames(
  shape: SignatureShape,
  direction: "input" | "output" = "output",
): string[] {
  return shapeFields(shape, direction).map((field) => field.name);
}

export function defaultInstructions(inputFields: SignatureShape, outputFields: SignatureShape): string {
  const inputs = shapeFieldNames(inputFields, "input").map((name) => `\`${name}\``).join(", ");
  const outputs = shapeFieldNames(outputFields, "output").map((name) => `\`${name}\``).join(", ");
  return `Given the fields ${inputs}, produce the fields ${outputs}.`;
}

/** Compact DSPy-style signature label, e.g. `question -> answer`. */
export function signatureLabel(
  signature: { readonly inputFields: SignatureShape; readonly outputFields: SignatureShape },
): string {
  return `${shapeFieldNames(signature.inputFields, "input").join(", ")} -> ${shapeFieldNames(signature.outputFields, "output").join(", ")}`;
}

function fieldDescriptionString(fields: readonly ShapeField[]): string {
  return fields.map((field, index) =>
    `${index + 1}. \`${field.name}\` (${field.typeName}): ${field.description}`).join("\n");
}

function dedent(text: string): string {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let indent = Infinity;
  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    indent = Math.min(indent, /^[\t ]*/.exec(line)?.[0].length ?? 0);
  }
  return !Number.isFinite(indent) || indent === 0
    ? lines.join("\n")
    : lines.map((line) => line.slice(indent)).join("\n");
}

export function formatFieldDescription(
  inputFields: SignatureShape,
  outputFields: SignatureShape,
  options?: { readonly omitInputs?: ReadonlySet<string> | readonly string[] },
): string {
  const omit = options?.omitInputs
    ? new Set(options.omitInputs)
    : undefined;
  const inputs = omit
    ? shapeFields(inputFields, "output").filter((field) => !omit.has(field.name))
    : shapeFields(inputFields, "output");
  return [
    `Your input fields are:\n${fieldDescriptionString(inputs)}`,
    `Your output fields are:\n${fieldDescriptionString(shapeFields(outputFields, "input"))}`
  ].join("\n");
}

export function formatTaskDescription(instructions: string): string {
  const objective = ["", ...dedent(instructions).split(/\r?\n/)].join(`\n${" ".repeat(8)}`);
  return `In adhering to this structure, your objective is: ${objective}`;
}

function chatFieldBlocks(fields: readonly ShapeField[], asInput: boolean): string {
  return fields.map((field) => {
    const value = asInput ? `{${field.name}}` : field.roleHint;
    return `[[ ## ${field.name} ## ]]\n${value}`;
  }).join("\n\n");
}

export function formatChatFieldStructure(inputFields: SignatureShape, outputFields: SignatureShape): string {
  return [
    "All interactions will be structured in the following way, with the appropriate values filled in.",
    chatFieldBlocks(shapeFields(inputFields, "output"), true),
    chatFieldBlocks(shapeFields(outputFields, "input"), false),
    "[[ ## completed ## ]]"
  ].filter(Boolean).join("\n\n");
}

export function formatJsonFieldStructure(inputFields: SignatureShape, outputFields: SignatureShape): string {
  const outputFieldsList = shapeFields(outputFields, "input");
  const outputs = Object.fromEntries(
    outputFieldsList.map((field) => [field.name, field.roleHint])
  );
  return [
    "All interactions will be structured in the following way, with the appropriate values filled in.",
    "Inputs will have the following structure:",
    chatFieldBlocks(shapeFields(inputFields, "output"), true),
    ...(outputFieldsList.length
      ? [
          "Outputs will be a JSON object with the following fields.",
          JSON.stringify(outputs, undefined, 2)
        ]
      : [])
  ].filter(Boolean).join("\n\n");
}

function outputTypeHint(field: ShapeField): string {
  if (field.typeDefinition === Reasoning || field.typeName === "string") {
    return "";
  }
  return ` (must be a ${field.typeName})`;
}

export function chatUserOutputRequirements(outputFields: SignatureShape): string {
  const fields = shapeFields(outputFields, "input");
  if (!fields.length) {
    return "";
  }
  const listed = fields.map((field) => `\`[[ ## ${field.name} ## ]]\`${outputTypeHint(field)}`).join(", then ");
  return `Respond with the corresponding output fields, starting with the field ${listed}, and then ending with the marker for \`[[ ## completed ## ]]\`.`;
}

export function jsonUserOutputRequirements(outputFields: SignatureShape): string {
  const fields = shapeFields(outputFields, "input");
  if (!fields.length) {
    return "";
  }
  const listed = fields.map((field) => `\`${field.name}\`${outputTypeHint(field)}`).join(", then ");
  const requirements = `Respond with a JSON object in the following order of fields: ${listed}.`;
  const toolFields = fields.filter((field) => field.typeDefinition === ToolCalls);
  if (!toolFields.length) {
    return requirements;
  }
  const example = Object.fromEntries(fields.map((field) => [
    field.name,
    field.typeDefinition === ToolCalls ? [{ name: "example_tool", args: JSON.stringify({ key: "value" }) }] : field.roleHint
  ]));
  return [
    requirements,
    "Write the JSON object in the assistant response body. Each tool call uses a tool name from the supplied list and an args string containing a JSON object.",
    `Example format: ${JSON.stringify(example)}`
  ].join("\n");
}

export function isPlainTextField(shape: SignatureShape, name: string): boolean {
  const table = fieldTable(shape);
  if (table) {
    return table[name]?.type === "string";
  }
  const tracked = getSchemaFields(shape)?.find(([field]) => field === name);
  if (tracked) {
    if (getSchemaType(tracked[1]) === Reasoning) {
      return true;
    }
    try {
      const protocol = (tracked[1] as { "~standard"?: { jsonSchema?: { input: (options: { target: "draft-2020-12" }) => unknown } } })["~standard"];
      const json = protocol?.jsonSchema?.input({ target: "draft-2020-12" });
      return Boolean(json && typeof json === "object" && !Array.isArray(json) && (json as { type?: unknown }).type === "string");
    } catch {
      return false;
    }
  }
  const root = jsonSchemaOf(shape, "input");
  const property = root?.properties && typeof root.properties === "object" && !Array.isArray(root.properties)
    ? (root.properties as Record<string, unknown>)[name]
    : undefined;
  return Boolean(property && typeof property === "object" && !Array.isArray(property) && (property as { type?: unknown }).type === "string");
}

export function renderChatFields(
  value: unknown,
  shape: SignatureShape,
  encode: (value: unknown) => string,
  complete = false,
): string {
  const historyFields = new Set(
    shapeFields(shape, "output").filter((field) => field.typeDefinition === History).map((field) => field.name)
  );
  const sections = Object.entries(objectValue(value)).flatMap(([name, field]) => {
    // History is listed in the system prompt but appended as prior messages (DSPy-style).
    if (historyFields.has(name)) {
      return [];
    }
    if (!name || name.trim() !== name || /[\r\n]/.test(name) || name === "completed") {
      throw new TypeError(`Invalid ChatAdapter field name: ${name}`);
    }
    const part = getAdapterContent(field);
    const content = part?.type === "text"
      ? part.text
      : isPlainTextField(shape, name) ? field : encode(field);
    return [`[[ ## ${name} ## ]]\n${content}`];
  });
  if (complete) {
    sections.push("[[ ## completed ## ]]");
  }
  return sections.join("\n\n");
}

export function renderMessage(
  role: Exclude<Message["role"], "tool">,
  render: (encode: (value: unknown) => string) => string,
): Message {
  const images: string[] = [];
  const content = render((value) => JSON.stringify(value, (_key, field: unknown) => {
    const part = getAdapterContent(field);
    if (!part) {
      return field;
    }
    if (part.type === "text") {
      return part.text;
    }
    if (part.type === "json") {
      return part.value;
    }
    if (role !== "user") {
      throw new TypeError("Images are supported only in user inputs");
    }
    images.push(part.url);
    return `[image ${images.length}]`;
  }));
  const media = images.length ? { images } : {};
  if (role === "assistant") {
    return { role: "assistant", content, ...media };
  }
  return { role, content, ...media };
}

export function fieldTable(shape: SignatureShape): Fields | undefined {
  const protocol = shape["~standard"];
  return protocol && "validate" in protocol ? undefined : shape as Fields;
}

export function describeShape(shape: SignatureShape, direction: "input" | "output"): string | undefined {
  const fields = fieldTable(shape);
  if (fields) {
    return JSON.stringify(fields);
  }

  try {
    const schema = jsonSchemaOf(shape, direction);
    return schema ? JSON.stringify(schema) : undefined;
  } catch {
    // Some transformations cannot be represented as JSON Schema.
    return undefined;
  }
}

export function extendObjectDescription(
  base: SignatureShape,
  field: string,
  property: Record<string, unknown>,
  direction: "input" | "output",
  prepend: boolean,
) {
  const description = describeShape(base, direction);
  const fields = fieldTable(base);
  const format = fields
    ? { type: "object", properties: fields, required: Object.keys(fields) }
    : description ? objectValue(JSON.parse(description)) : {};
  const properties = format.properties ? objectValue(format.properties) : {};
  if ((format.type && format.type !== "object") || Object.hasOwn(properties, field)) {
    throw new TypeError(`Expected an object without the reserved field ${JSON.stringify(field)}`);
  }
  const required: unknown[] = Array.isArray(format.required) ? format.required : [];
  return {
    ...format,
    type: "object",
    properties: prepend ? { [field]: property, ...properties } : { ...properties, [field]: property },
    required: prepend ? [field, ...required] : [...required, field]
  };
}

export function systemMessage(
  signature: { instructions: string; inputFields: SignatureShape; outputFields: SignatureShape },
  fieldStructure: string,
): Message {
  return {
    role: "system",
    content: [
      formatFieldDescription(signature.inputFields, signature.outputFields),
      fieldStructure,
      formatTaskDescription(signature.instructions)
    ].join("\n")
  };
}

export function objectValue(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Adapter expects an object");
  }
  return value as Record<string, unknown>;
}

export function checkFields(shape: SignatureShape, values: Record<string, unknown>, side = "output"): void {
  for (const [name, field] of Object.entries(fieldTable(shape) ?? {})) {
    const type = typeof values[name];
    if (!Object.hasOwn(values, name) || type !== field.type) {
      throw new TypeError(`Expected ${side} field "${name}" of type ${field.type}`);
    }
  }
}
