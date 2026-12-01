import type { CallStart } from "@dsts/core";

interface Payload { readonly input?: unknown; readonly output?: unknown }

function decode(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function moduleOutput(output: unknown): unknown {
  if (typeof output !== "object" || output === null || !("values" in output)) {
    return output;
  }
  const prediction = output as { values: unknown; history?: unknown };
  // Keep ReAct (and similar) trajectory alongside unwrapped values.
  if (Array.isArray(prediction.history)) {
    const values = prediction.values;
    return {
      ...(values && typeof values === "object" && !Array.isArray(values)
        ? values as Record<string, unknown>
        : { values }),
      history: prediction.history
    };
  }
  return prediction.values;
}

function lmInput(input: unknown): unknown {
  if (input && typeof input === "object" && !Array.isArray(input) && "messages" in input) {
    const request = input as { messages: unknown; tools?: unknown };
    return {
      prompt: null,
      messages: request.messages,
      ...(request.tools !== undefined ? { tools: request.tools } : {})
    };
  }
  if (Array.isArray(input)) {
    return { prompt: null, messages: input };
  }
  return input;
}

/**
 * Shape LM spans like a chat Response(message=…): omit empty text/reasoning so
 * native thinking (`message.reasoning`) vs text-simulated thought (`message.content`)
 * is obvious — an absent key means that channel was unused.
 */
function lmOutput(output: unknown): unknown {
  if (!output || typeof output !== "object" || Array.isArray(output)) {
    return output;
  }
  const response = output as {
    text?: unknown;
    reasoning?: unknown;
    toolCalls?: unknown;
    usage?: unknown;
  };
  const message: Record<string, unknown> = { role: "assistant" };
  if (typeof response.text === "string" && response.text) {
    message.content = response.text;
  }
  if (typeof response.reasoning === "string" && response.reasoning) {
    message.reasoning = response.reasoning;
  }
  if (Array.isArray(response.toolCalls)) {
    message.toolCalls = response.toolCalls;
  }
  return {
    message,
    ...(response.usage !== undefined ? { usage: response.usage } : {})
  };
}

export function captureCall(
  event: Pick<CallStart, "kind" | "input"> & { readonly output?: unknown },
): Payload {
  const output = event.output;
  if (event.kind === "tool") {
    return {
      input: typeof event.input === "string" ? decode(event.input) : event.input,
      output
    };
  }
  if (event.kind === "lm") {
    return { input: lmInput(event.input), output: lmOutput(output) };
  }
  if (event.kind === "module") {
    return { input: event.input, output: moduleOutput(output) };
  }
  return { input: event.input, output };
}
