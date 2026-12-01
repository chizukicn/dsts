import type { Message } from "../clients/lm";
import type { Context } from "../primitives/context";
import type { PredictionOptions } from "../primitives/prediction";
import type { StartToolRun, Tool, ToolCall, ToolDefinition, ToolOptions, ToolParameters, ToolRun } from "../primitives/tool";
import type {
  SignatureArg,
  SignatureOutput,
  SignatureShape
} from "../signatures/signature";
import { checkFields, describeShape, fieldTable, objectValue, shapeFieldNames, signatureLabel } from "../adapters/format";
import { History } from "../primitives/history";
import { defineModule, resolveModuleSignature } from "../primitives/module";
import { Prediction } from "../primitives/prediction";
import { Reasoning } from "../primitives/reasoning";
import {
  defineTool,
  promptToolParameters,
  startToolRun,
  ToolCalls,
  toolRuns,
  Tools
} from "../primitives/tool";
import { TurnBudget } from "../primitives/turn-budget";
import { schema } from "../signatures/schema";
import { withToolFieldStream } from "../streams/tool-field-stream";
import { generateCallId } from "../utils/id";
import { Predict } from "./predict";

/** Put native-channel thought on `reasoning`; text-simulated thought on `content`. */
function assistantThought(nextThought: InstanceType<typeof Reasoning>): {
  readonly content?: string;
  readonly reasoning?: string;
} {
  if (!nextThought.content) {
    return {};
  }
  return nextThought.native
    ? { reasoning: nextThought.content }
    : { content: nextThought.content };
}

function assistantMessage(nextThought: InstanceType<typeof Reasoning>, toolCalls?: readonly ToolCall[]): Message {
  const thought = assistantThought(nextThought);
  if (toolCalls) {
    return { role: "assistant", toolCalls, ...thought };
  }
  // Plain assistant messages require `content`; keep it empty when thought is native-only.
  return {
    role: "assistant",
    content: thought.content ?? "",
    ...(thought.reasoning !== undefined ? { reasoning: thought.reasoning } : {})
  };
}

export interface ToolResult {
  readonly call: ToolCall;
  readonly content: string;
  readonly isError: boolean;
}

export interface ReActTurn {
  readonly nextThought?: InstanceType<typeof Reasoning>;
  readonly results: readonly ToolResult[];
}

export interface ReActOptions<Args extends readonly object[] = readonly Record<string, unknown>[]> {
  readonly tools: { readonly [K in keyof Args]: ToolOptions<Args[K] & Record<string, unknown>, ToolParameters<Args[K]> | Tool["parameters"]> };
  readonly maxIters?: number;
  readonly predictId?: string;
}

export class ReActPrediction<O> extends Prediction<O> {
  constructor(
    values: Readonly<O>,
    readonly history: readonly ReActTurn[],
    options?: PredictionOptions,
  ) {
    super(values, options);
  }
}

function submitDefinition(shape: SignatureShape): ToolDefinition {
  const fields = fieldTable(shape);
  const schema = fields
    ? {
        type: "object",
        properties: fields,
        required: Object.keys(fields),
        additionalProperties: false
      }
    : JSON.parse(describeShape(shape, "input") ?? "{}");
  return {
    name: "submit",
    description: "Submit the final outputs for the task.",
    parameters: promptToolParameters({ ...objectValue(schema), type: "object" })
  };
}

export const ReAct = defineModule(<const S extends SignatureArg, const Args extends readonly object[] = readonly Record<string, unknown>[]>(
  signatureArg: S,
  options: ReActOptions<Args>,
) => {
  const signature = resolveModuleSignature(signatureArg);
  type Output = SignatureOutput<typeof signature.outputFields>;
  const tools = new Map<string, Tool>();
  const maxIters = options.maxIters ?? 20;
  if (!Number.isSafeInteger(maxIters) || maxIters < 1) {
    throw new RangeError("maxIterations must be a positive integer");
  }
  for (const tool of options.tools) {
    if (!/^[\w-]{1,64}$/.test(tool.name) || tool.name === "submit" || tools.has(tool.name)) {
      throw new TypeError(`Invalid, reserved, or duplicate tool name: ${tool.name}`);
    }
    tools.set(tool.name, "~standard" in tool.parameters ? defineTool(tool as ToolOptions<object>) : tool as Tool);
  }
  const inputs = shapeFieldNames(signature.inputFields).map((name) => `\`${name}\``).join(", ");
  const outputs = shapeFieldNames(signature.outputFields).map((name) => `\`${name}\``).join(", ");
  const toolNames = [...tools.keys(), "submit"].map((name) => `\`${name}\``).join(", ");
  const instructions = [
    signature.instructions,
    `You are an Agent. Use the supplied tools to produce ${outputs} from ${inputs}.`,
    "Call tools when more information is needed.",
    `When the final answer is ready, call \`submit\` with ${outputs}. Put the final answer in the call arguments.`,
    `The available tools are: ${toolNames}.`
  ].join("\n").trim();
  const predict = new Predict(
    signature
      .with({
        instructions,
        outputFields: schema.object({
          nextThought: Reasoning,
          toolCalls: ToolCalls
        })
      })
      .addInputField("history", History)
      .addInputField("tools", Tools)
      .addInputField("turnBudget", TurnBudget),
    { predictId: options.predictId },
  );
  const submit = {
    ...submitDefinition(signature.outputFields),
    async execute(args: Record<string, unknown>) {
      checkFields(signature.outputFields, args);
      return signature.validateOutputs(args);
    }
  };

  async function forward(inputs: Parameters<typeof signature.validateInputs>[0], context?: Context) {
    const signal = context?.abortSignal;
    signal?.throwIfAborted();
    const values = await signature.validateInputs(inputs);
    const messages: Message[] = [];
    const definitions: ToolDefinition[] = [...tools.values(), submit];
    const history: ReActTurn[] = [];
    const seenIds = new Set<string>();
    let budget = new TurnBudget(maxIters);

    for (;;) {
      signal?.throwIfAborted();
      const final = budget.remaining === 0;
      const toolContext = withToolFieldStream(context, {
        toolName: submit.name,
        afterFields: ["nextThought"]
      });
      const runs = new Map<string, ToolRun>();
      const start: StartToolRun = (name, definition, index) => {
        const run = startToolRun(toolContext, name, generateCallId(), definition, index);
        runs.set(run.toolCallId, run);
        return run;
      };
      const prediction = await predict({
        ...objectValue(values),
        history: messages,
        tools: final ? [submit] : definitions,
        turnBudget: budget
      } as Parameters<typeof predict>[0], {
        ...toolContext,
        [toolRuns]: start
      }).catch(async (error: unknown) => {
        await Promise.all([...runs.values()].map((run) => run.fail(error)));
        throw error;
      });
      const { toolCalls: calls, nextThought } = prediction.values;
      const ids = new Set(calls.map((call) => call.id));
      const invalidIds = ids.size !== calls.length || calls.some((call) => !call.id || seenIds.has(call.id));
      const failure = invalidIds ? new TypeError("ReAct requires unique tool call IDs") : undefined;
      for (const [id, run] of runs) {
        if (failure || signal?.aborted || !ids.has(id)) {
          await run.fail(failure ?? signal?.reason ?? new Error("Missing completed tool input"));
        }
      }
      if (failure) {
        throw failure;
      }
      signal?.throwIfAborted();
      for (const id of ids) {
        seenIds.add(id);
      }
      if (!calls.length) {
        if (nextThought.content) {
          history.push({ nextThought, results: [] });
          // Native thought stays on the reasoning channel. Text-simulated thought
          // must not become assistant `content`, or the next turn treats it as the answer.
          if (nextThought.native) {
            messages.push(assistantMessage(nextThought));
          }
        }
        if (final) {
          throw new Error("ReAct ended without a valid submit call: the final model reply contained no tool calls");
        }
        budget = budget.reset(0);
        continue;
      }
      interface BatchEntry {
        result: ToolResult;
        submission?: { output: Output };
      }
      const batch = await Promise.all(calls.map(async (call): Promise<BatchEntry> => {
        const isSubmit = call.name === submit.name;
        const tool = isSubmit ? submit : final ? undefined : tools.get(call.name);
        const streamed = runs.get(call.id);
        const run = streamed ?? startToolRun(toolContext, call.name, call.id, tool);
        let executionStarted = false;
        try {
          signal?.throwIfAborted();
          if (!streamed && call.args) {
            run.push(call.args);
          }
          run.collectInput(call.args);
          const input = await run.ready;
          if (!tool) {
            throw new Error(`Tool unavailable: ${call.name}`);
          }
          if (isSubmit && calls.length !== 1) {
            throw new Error("Call submit on its own after all other tools have returned");
          }
          executionStarted = true;
          if (isSubmit) {
            const output = await run.execute(input, () => submit.execute(input));
            return { result: { call, content: "Accepted", isError: false }, submission: { output } };
          }
          const result = await run.execute(input, (scope) => tool.execute(input, scope));
          const content = JSON.stringify(result) ?? "null";
          return { result: { call, content, isError: false } };
        } catch (error) {
          if (!executionStarted) {
            await run.fail(error);
          }
          signal?.throwIfAborted();
          return {
            result: {
              call,
              content: error instanceof Error ? error.message : "Tool execution failed",
              isError: true
            }
          };
        }
      }));
      signal?.throwIfAborted();
      const results = batch.map(({ result: entry }) => entry);
      history.push({ ...(nextThought.content && { nextThought }), results });
      const submission = batch.find((entry) => entry.submission)?.submission;
      if (submission) {
        return new ReActPrediction<Output>(submission.output, history);
      }

      messages.push(assistantMessage(nextThought, calls));
      for (const entry of results) {
        messages.push({
          role: "tool",
          toolCallId: entry.call.id,
          content: entry.isError ? JSON.stringify({ error: entry.content }) : entry.content
        });
      }
      if (final) {
        throw new Error("ReAct ended without a valid submit call");
      }
      budget = budget.consume();
    }
  }

  return {
    name: "ReAct",
    forward,
    meta: { signature: signatureLabel(signature) },
    properties: { signature, predict }
  };
});
