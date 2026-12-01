import type { LM, LMDelta, Message } from "../clients/lm";
import type { Context } from "../primitives/context";
import type { Example } from "../primitives/example";
import type { ToolDefinition, ToolRun } from "../primitives/tool";
import type { Signature, SignatureInput, SignatureOutput, SignatureShape } from "../signatures/signature";
import type { FieldDelta } from "../streams/field-stream";
import type { ToolInputObserver } from "./json-tool-input";
import { traceLM } from "../clients/lm";
import { withCallbacks } from "../primitives/callbacks";
import { History } from "../primitives/history";
import { Reasoning } from "../primitives/reasoning";
import { streamedToolCallId, ToolCalls, toolRuns, Tools, UnsupportedToolCallingError } from "../primitives/tool";
import { schema } from "../signatures/schema";
import { fieldsOfType } from "../signatures/schema-fields";
import { collectLMStream } from "../streams/collect-lm-stream";
import { objectValue, renderChatFields, renderMessage, shapeFieldNames, signatureLabel } from "./format";
import { withoutWireFields } from "./wire";

const toolResultFields = schema.object({
  toolResults: schema.array(schema.object({
    toolCallId: schema.string(),
    content: schema.string()
  }))
});

function collectFieldArrays<T>(values: Record<string, unknown>, fields: readonly string[]): T[] {
  return fields.flatMap((field) => {
    const value = values[field];
    return Array.isArray(value) ? value as T[] : [];
  });
}

export interface AdapterOptions {
  /**
   * When false, skip provider function-calling and keep `toolCalls` on the wire
   * (text-simulated tools). Default true.
   */
  readonly nativeTools?: boolean;
}

export abstract class Adapter<I extends SignatureShape, O extends SignatureShape> {
  streamFields?: (fields: readonly string[], outputFields: SignatureShape) => (chunk: string) => readonly FieldDelta[];
  protected streamToolInputs?: (fields: readonly string[], observer: ToolInputObserver) => (chunk: string) => void;
  /** When false, never use native function calling for ToolCalls fields. */
  nativeTools: boolean;

  constructor(options?: AdapterOptions) {
    this.nativeTools = options?.nativeTools ?? true;
  }

  abstract format(
    signature: Signature<I, O>,
    demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[],
    inputs: SignatureOutput<I>,
    context?: Context,
  ): readonly Message[];

  abstract parse(signature: Signature<I, O>, completion: string, context?: Context): unknown;

  protected formatUser(values: unknown, fields: SignatureShape, requirements = ""): Message {
    return renderMessage("user", (encode) => {
      const body = renderChatFields(values, fields, encode);
      return [body, requirements].filter(Boolean).join("\n\n");
    });
  }

  protected formatAssistant(_signature: Signature<I, O>, values: Record<string, unknown>): Message {
    return { role: "assistant", content: JSON.stringify(values, undefined, 2) };
  }

  async call(
    lm: LM,
    signature: Signature<I, O>,
    demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[],
    values: SignatureOutput<I>,
    options?: Context,
  ): Promise<unknown> {
    const record = objectValue(values);
    const toolOutputs = fieldsOfType(signature.outputFields, ToolCalls);
    const reasoningOutputs = fieldsOfType(signature.outputFields, Reasoning);
    const historyInputs = fieldsOfType(signature.inputFields, History);
    const toolsInputs = fieldsOfType(signature.inputFields, Tools);
    const tools = collectFieldArrays<ToolDefinition>(record, toolsInputs);

    const stream = options?.stream;
    const needsToolDeltas = stream || options?.callbacks?.some((callback) => callback.onToolStart);
    const runs = options?.[toolRuns];
    const streamFeatures = needsToolDeltas ? lm.supports?.({ stream: true, context: options }) : undefined;
    const features = lm.supports?.({ stream: Boolean(stream), context: options });
    const nativeReasoning = reasoningOutputs.length > 0 && features?.includes("reasoning");
    const tryNativeTools = this.nativeTools
      && toolOutputs.length > 0
      && tools.length > 0
      && features?.includes("tools") !== false;

    if (tryNativeTools) {
      try {
        const prior = collectFieldArrays<Message>(record, historyInputs);
        // Match DSPy native FC: Tools leave the prompt; History stays listed but is
        // rendered as prior messages. Native-channel Reasoning leaves the wire too;
        // text-simulated Reasoning (e.g. nextThought) stays so it can still be filled.
        const omitInputs = [...toolsInputs];
        const omitOutputs = [
          ...toolOutputs,
          ...(nativeReasoning ? reasoningOutputs : [])
        ];
        const wire = withoutWireFields(signature, demos, {
          ...(omitInputs.length ? { inputs: omitInputs } : {}),
          ...(omitOutputs.length ? { outputs: omitOutputs } : {})
        });

        const skipRender = new Set([...toolsInputs, ...historyInputs]);
        const formatValues = Object.fromEntries(
          Object.entries(record).filter(([name]) => !skipRender.has(name))
        ) as SignatureOutput<I>;

        const wireLabel = signatureLabel(wire.signature);
        const formatted = await withCallbacks(options, {
          kind: "adapter",
          name: `${this.constructor.name}.format`,
          input: {
            inputs: formatValues,
            demos: wire.demos.map((demo) => ({ ...objectValue(demo.inputs), ...objectValue(demo.labels) })),
            signature: wireLabel
          },
          meta: { signature: wireLabel }
        }, (scope) => this.format(wire.signature, wire.demos, formatValues, scope));

        const messages = [...formatted, ...prior];
        // Wire Reasoning without a tool call becomes a wasted thought-only turn.
        // Anchor onto the formatted user turn — never append after tool history, or the
        // reminder becomes a dangling user message (see multi-turn ReAct traces).
        if (!nativeReasoning && reasoningOutputs.length) {
          const reminder = "You must call at least one tool in this turn (use `submit` when the final outputs are ready). Put any JSON output fields in the same assistant message as the tool call(s); never respond with only the JSON fields.";
          let anchor = formatted.length - 1;
          while (anchor >= 0 && messages[anchor]?.role !== "user") {
            anchor -= 1;
          }
          const target = anchor >= 0 ? messages[anchor] : undefined;
          if (target && typeof target.content === "string") {
            messages[anchor] = { ...target, content: `${target.content}\n\n${reminder}` };
          } else {
            messages.splice(formatted.length, 0, { role: "user", content: reminder });
          }
        }
        const useStream = Boolean(
          streamFeatures?.includes("streaming") && streamFeatures.includes("tools")
        );
        const body = { messages, tools };
        const definitions = new Map(tools.map((tool) => [tool.name, tool]));
        const streamedCalls = new Map<string, { run: ToolRun; args: string }>();
        let delivered = false;
        const response = await traceLM(lm, "LM", body, options, async (scope) => {
          if (!useStream || !lm.stream) {
            return lm.generate(body, scope);
          }
          const reasoningFields = nativeReasoning && stream
            ? reasoningOutputs.filter((field) => stream.fields.includes(field))
            : [];
          const wireReasoning = !nativeReasoning && stream
            ? reasoningOutputs.filter((field) => stream.fields.includes(field))
            : [];
          const consumeWireThought = wireReasoning.length && this.streamFields
            ? this.streamFields(wireReasoning, wire.signature.outputFields)
            : undefined;
          return collectLMStream(lm.stream(body, scope), async (event) => {
            scope?.abortSignal?.throwIfAborted();
            if (event.type === "tool-call-delta") {
              delivered = true;
              const { call, index, inputEvent } = event;
              let streamed = streamedCalls.get(call.id);
              if (runs && !streamed && (inputEvent?.type === "tool-input-start" || (
                call.id && call.args && definitions.has(call.name)
              ))) {
                const run = runs(call.name, definitions.get(call.name), index);
                streamed = { run, args: "" };
                streamedCalls.set(call.id, streamed);
              }
              if (streamed) {
                const inputTextDelta = inputEvent?.type === "tool-input-delta"
                  ? inputEvent.delta
                  : call.args.startsWith(streamed.args) ? call.args.slice(streamed.args.length) : "";
                streamed.args = call.args;
                if (inputTextDelta) {
                  streamed.run.push(inputTextDelta);
                }
                if (inputEvent?.type === "tool-input-complete") {
                  streamed.run.collectInput(call.args);
                }
              }
            } else if (event.type === "reasoning-delta" && stream && reasoningFields.length) {
              for (const field of reasoningFields) {
                await stream.emit(tagFieldDelta({ type: "field-delta", field, delta: event.delta }, options?.predictId));
              }
            } else if (event.type === "text-delta" && stream && consumeWireThought) {
              for (const part of consumeWireThought(event.delta)) {
                await stream.emit(tagFieldDelta(part, options?.predictId));
              }
            }
          });
        });
        options?.abortSignal?.throwIfAborted();
        if (!response.toolCalls) {
          throw delivered
            ? new TypeError("Streaming tool call did not produce toolCalls")
            : new UnsupportedToolCallingError();
        }

        // Parse remaining wire outputs (e.g. text-simulated nextThought) from completion text.
        let parsed: Record<string, unknown> = {};
        const wireOutputs = shapeFieldNames(wire.signature.outputFields, "output");
        const completion = response.text.trim();
        if (completion && wireOutputs.length) {
          const reasoningOnly = wireOutputs.length === reasoningOutputs.length
            && wireOutputs.every((field) => reasoningOutputs.includes(field));
          // Models often put free-form thought in `content` beside tool calls; don't JSON-parse that.
          if (reasoningOnly && !/^\s*[[{`"']/.test(completion)) {
            parsed = Object.fromEntries(wireOutputs.map((field) => [field, completion]));
          } else {
            try {
              parsed = objectValue(await withCallbacks(options, {
                kind: "adapter",
                name: `${this.constructor.name}.parse`,
                input: { signature: wireLabel, completion },
                meta: { signature: wireLabel }
              }, (scope) => this.parse(wire.signature, completion, scope)));
            } catch {
              parsed = reasoningOnly
                ? Object.fromEntries(wireOutputs.map((field) => [field, completion]))
                : {};
            }
          }
        }

        const reasoningValues: Record<string, unknown> = {};
        for (const field of reasoningOutputs) {
          if (Object.hasOwn(parsed, field)) {
            // Parsed from completion text → not native-channel reasoning.
            continue;
          }
          reasoningValues[field] = nativeReasoning && response.reasoning
            ? { content: response.reasoning, native: true as const }
            // Free-form text alongside tool calls (text-simulated thought).
            : (response.text ?? "");
        }
        const toolCalls = streamedCalls.size
          ? response.toolCalls.map((call) => ({
              ...call,
              [streamedToolCallId]: streamedCalls.get(call.id)?.run.toolCallId
            }))
          : response.toolCalls;
        return {
          ...parsed,
          ...Object.fromEntries(toolOutputs.map((field) => [field, toolCalls])),
          ...reasoningValues
        };
      } catch (error) {
        if (!(error instanceof UnsupportedToolCallingError)) {
          throw error;
        }
      }
    }

    const wire = nativeReasoning
      ? withoutWireFields(signature, demos, { outputs: reasoningOutputs })
      : { signature, demos };
    const wireLabel = signatureLabel(wire.signature);
    const prior = collectFieldArrays<Message>(record, historyInputs);
    const history = toolOutputs.length
      ? prior.map((message): Message => {
          if (message.role === "tool") {
            return this.formatUser({
              toolResults: [{ toolCallId: message.toolCallId, content: message.content }]
            }, toolResultFields);
          }
          if ("toolCalls" in message) {
            const calls = message.toolCalls.map(({ id, name, args }) => ({ id, name, args }));
            return this.formatAssistant(wire.signature, {
              ...Object.fromEntries(toolOutputs.map((field) => [field, calls])),
              ...Object.fromEntries(nativeReasoning ? [] : reasoningOutputs.map((field) => [field, message.content ?? ""]))
            });
          }
          return message;
        })
      : prior;
    const formatValues = historyInputs.length
      ? Object.fromEntries(
        Object.entries(record).filter(([name]) => !historyInputs.includes(name))
      ) as SignatureOutput<I>
      : values;

    const formatted = await withCallbacks(options, {
      kind: "adapter",
      name: `${this.constructor.name}.format`,
      input: {
        inputs: formatValues,
        demos: wire.demos.map((demo) => ({ ...objectValue(demo.inputs), ...objectValue(demo.labels) })),
        signature: wireLabel
      },
      meta: { signature: wireLabel }
    }, (scope) => this.format(wire.signature, wire.demos, formatValues, scope));

    const request = { messages: [...formatted, ...history] };
    const streamedInputs = new Map<string, Map<number, { run: ToolRun; name: string; args?: string }>>();
    const canStreamTools = toolOutputs.length > 0 && this.streamToolInputs && lm.stream
      && streamFeatures?.includes("streaming");
    const consumeTools = runs && canStreamTools
      ? this.streamToolInputs?.(toolOutputs, {
          start(field, index, name) {
            const calls = streamedInputs.get(field) ?? new Map();
            if (calls.has(index)) {
              return;
            }
            const run = runs(name, tools.find((tool) => tool.name === name), index);
            calls.set(index, { run, name });
            streamedInputs.set(field, calls);
          },
          delta(field, index, delta) {
            streamedInputs.get(field)?.get(index)?.run.push(delta);
          },
          complete(field, index, name, args) {
            const input = streamedInputs.get(field)?.get(index);
            if (input?.name === name && input.args === undefined) {
              input.args = args;
              input.run.collectInput(args);
            }
          }
        })
      : undefined;
    const response = await traceLM(lm, "LM", request, options, async (scope) => {
      if (!stream && !canStreamTools) {
        return lm.generate(request, scope);
      }
      if ((!canStreamTools && !features?.includes("streaming")) || !lm.stream) {
        throw new TypeError("Streaming requires a streaming LM");
      }
      const emit = stream && this.fieldDeltas(
        stream,
        nativeReasoning ? reasoningOutputs : [],
        Boolean(consumeTools),
        wire.signature.outputFields,
        options?.predictId,
      );
      return collectLMStream(lm.stream(request, scope), async (delta) => {
        scope?.abortSignal?.throwIfAborted();
        await emit?.(delta);
        if (delta.type === "text-delta") {
          consumeTools?.(delta.delta);
        }
      });
    });
    options?.abortSignal?.throwIfAborted();
    const parsed = await withCallbacks(options, {
      kind: "adapter",
      name: `${this.constructor.name}.parse`,
      input: { signature: wireLabel, completion: response.text },
      meta: { signature: wireLabel }
    }, (scope) => this.parse(wire.signature, response.text, scope));
    const valuesWithRuns = streamedInputs.size ? { ...objectValue(parsed) } : undefined;
    for (const [field, inputs] of streamedInputs) {
      const calls = valuesWithRuns?.[field];
      if (Array.isArray(calls) && valuesWithRuns) {
        valuesWithRuns[field] = calls.map((call, index) => {
          const input = inputs.get(index);
          return input?.args !== undefined && call?.name === input.name && call?.args === input.args
            ? { ...call, [streamedToolCallId]: input.run.toolCallId }
            : call;
        });
      }
    }
    return nativeReasoning
      ? {
          ...(valuesWithRuns ?? objectValue(parsed)),
          ...Object.fromEntries(reasoningOutputs.map((field) => [
            field,
            response.reasoning
              ? { content: response.reasoning, native: true }
              : (response.text ?? "")
          ]))
        }
      : valuesWithRuns ?? parsed;
  }

  private fieldDeltas(
    stream: NonNullable<Context["stream"]>,
    reasoning: readonly string[],
    canStreamTools: boolean,
    outputFields: SignatureShape,
    predictId?: string,
  ) {
    const textFields = stream.fields.filter((field) => !reasoning.includes(field));
    if ((!reasoning.length || textFields.length) && !this.streamFields && !canStreamTools) {
      throw new TypeError("Streaming text fields requires a field-streaming adapter");
    }
    const consume = this.streamFields?.(textFields, outputFields);
    const selected = reasoning.filter((field) => stream.fields.includes(field));
    return async (part: LMDelta) => {
      if (part.type === "reasoning-delta") {
        for (const field of selected) {
          await stream.emit(tagFieldDelta({ type: "field-delta", field, delta: part.delta }, predictId));
        }
      } else if (part.type === "text-delta") {
        for (const event of consume?.(part.delta) ?? []) {
          await stream.emit(tagFieldDelta(event, predictId));
        }
      }
    };
  }
}

function tagFieldDelta(event: FieldDelta, predictId?: string): FieldDelta {
  return predictId !== undefined && event.predictId === undefined
    ? { ...event, predictId }
    : event;
}

export interface ModelAdapter<I extends SignatureShape, O extends SignatureShape> {
  call: (
    lm: LM,
    signature: Signature<I, O>,
    demos: readonly Example<SignatureOutput<I>, SignatureInput<O>>[],
    inputs: SignatureOutput<I>,
    options?: Context,
  ) => Promise<unknown>;
}
