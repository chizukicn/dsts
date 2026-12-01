import type { StandardSchema } from "../../signatures/schema";
import type { Context } from "../context";
import type { ToolDefinition } from "./tool-calling";
import { schema } from "../../signatures/schema";
import { generateCallId } from "../../utils/id";
import { defineClassType } from "../type";

export interface Tool extends ToolDefinition {
  execute: (args: Record<string, unknown>, options?: Context) => unknown;
}

export type ToolParameters<Args extends object> = StandardSchema<unknown, Args> & {
  readonly "~standard": {
    readonly jsonSchema: {
      readonly input: (options: { target: "draft-2020-12" }) => Record<string, unknown>;
    };
  };
};

export interface ToolOptions<Args extends object, Parameters = ToolParameters<Args>> {
  readonly name: string;
  readonly description: string;
  readonly parameters: Parameters;
  readonly execute: (args: NoInfer<Args>, options?: Context) => unknown;
}

type ToolConfig<Args extends object> = Omit<ToolOptions<Args>, "name" | "execute">;

export function defineTool<Args extends object>(
  name: string,
  options: ToolConfig<Args>,
  handler: ToolOptions<Args>["execute"],
): Tool;
export function defineTool<Args extends object>(options: ToolOptions<Args>): Tool;
export function defineTool<Args extends object>(
  nameOrOptions: string | ToolOptions<Args>,
  options?: ToolConfig<Args>,
  handler?: ToolOptions<Args>["execute"],
): Tool {
  let definition: ToolOptions<Args>;
  if (typeof nameOrOptions === "string") {
    if (!options || typeof handler !== "function") {
      throw new TypeError(`Tool "${nameOrOptions}" requires options and a handler`);
    }
    definition = { ...options, name: nameOrOptions, execute: handler };
  } else {
    definition = nameOrOptions;
  }
  const { name, description, parameters, execute } = definition;
  const protocol = parameters["~standard"];
  const parametersSchema = protocol.jsonSchema.input({ target: "draft-2020-12" });
  if (parametersSchema.type !== "object") {
    throw new TypeError(`Tool "${name}" requires an object parameter schema`);
  }

  return {
    name,
    description,
    parameters: promptToolParameters(parametersSchema),
    async execute(args, options) {
      options?.abortSignal?.throwIfAborted();
      const result = await protocol.validate(args);
      options?.abortSignal?.throwIfAborted();
      if (result.issues) {
        throw new TypeError(`Invalid arguments for "${name}": ${result.issues.map((issue) => issue.message).join("; ")}`);
      }
      return execute(result.value, options);
    }
  };
}

/** Drop JSON Schema meta that burns tokens and adds nothing for tool calling. */
export function promptToolParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _schema, ...rest } = parameters;
  return rest;
}

function promptToolDefinition(tool: ToolDefinition): ToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    parameters: promptToolParameters(tool.parameters)
  };
}

/** Input field type: tool definitions offered to the LM for this call. */
const ToolsClass = class Tools extends Array<ToolDefinition> {
  constructor(tools: readonly ToolDefinition[] = []) {
    super();
    if (tools.length) {
      this.push(...tools);
    }
  }
};

export const Tools = defineClassType(ToolsClass, {
  schema: schema.custom<readonly ToolDefinition[]>({
    validate: (value) => {
      if (value instanceof ToolsClass) {
        return { value: [...value] };
      }
      return Array.isArray(value)
        ? { value: value as readonly ToolDefinition[] }
        : { issues: [{ message: "Expected a list of tools" }] };
    },
    jsonSchema: {
      input: () => ({ type: "array", description: "Tools available for this call" }),
      output: () => ({ type: "array", description: "Tools available for this call" })
    }
  }),
  parse: (tools) => new ToolsClass(tools),
  format: (tools) => ({ type: "json", value: tools.map(promptToolDefinition) })
});

/** Internal ID assigned when publishing the first streamed input event. */
export const streamedToolCallId = Symbol("dsts.streamedToolCallId");

/** Wire shape the LM fills — `id` is assigned by us after parse. */
export interface ToolCallInput {
  readonly name: string;
  readonly args: string;
  readonly providerState?: unknown;
  readonly [streamedToolCallId]?: string;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: string;
  readonly providerState?: unknown;
}

const toolCallSchema = schema.custom<ToolCallInput, ToolCallInput>({
  validate(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { issues: [{ message: "Expected a tool call object" }] };
    }
    const record = value as Record<string | symbol, unknown>;
    const streamId = record[streamedToolCallId];
    if (typeof record.name !== "string" || !record.name) {
      return { issues: [{ message: "Expected tool call name" }] };
    }
    if (typeof record.args !== "string") {
      return { issues: [{ message: "Expected tool call args string" }] };
    }
    return {
      value: {
        name: record.name,
        args: record.args,
        ...(typeof streamId === "string" && { [streamedToolCallId]: streamId }),
        ...("providerState" in record ? { providerState: record.providerState } : {})
      }
    };
  },
  // Prompt / JSON schema: model only produces name + args (never id).
  jsonSchema: {
    input: () => ({
      type: "object",
      properties: {
        name: { type: "string" },
        args: { type: "string" }
      },
      required: ["name", "args"],
      additionalProperties: false
    }),
    output: () => ({
      type: "object",
      properties: {
        name: { type: "string" },
        args: { type: "string" }
      },
      required: ["name", "args"],
      additionalProperties: false
    })
  }
});

/** Output field type: tool calls produced by the LM. */
const ToolCallsClass = class ToolCalls extends Array<ToolCall> {
  constructor(calls: readonly ToolCall[] = []) {
    super();
    if (calls.length) {
      this.push(...calls);
    }
  }
};

export const ToolCalls = defineClassType(ToolCallsClass, {
  schema: schema.array(toolCallSchema),
  parse: (calls) => new ToolCallsClass(calls.map((call) => ({
    name: call.name,
    args: call.args,
    id: call[streamedToolCallId] ?? generateCallId(),
    ...(call.providerState !== undefined ? { providerState: call.providerState } : {})
  }))),
  format: (calls) => ({ type: "json", value: serializeToolCalls(calls) })
});

export function serializeToolCalls(calls: readonly ToolCall[]) {
  return calls.map(({ id, name, args }) => ({ id, name, args }));
}
