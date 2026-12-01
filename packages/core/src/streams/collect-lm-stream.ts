import type { LMDelta, LMResponse, LMStreamPart } from "../clients/lm";
import type { ToolCall } from "../primitives/tool";

/** Fold an LM stream into a final response. Requires a trailing `finish` part. */
export async function collectLMStream(
  parts: AsyncIterable<LMStreamPart>,
  onPart?: (part: LMDelta) => void | Promise<void>,
): Promise<LMResponse> {
  let text = "";
  let reasoning = "";
  let sawTools = false;
  const calls = new Map<number, ToolCall>();
  let finished: LMResponse | true | undefined;

  for await (const part of parts) {
    if (finished !== undefined) {
      throw new TypeError("LM stream continued after finish");
    }
    if (part.type === "finish") {
      finished = part.response ?? true;
      continue;
    }
    await onPart?.(part);
    if (part.type === "text-delta") {
      text += part.delta;
    } else if (part.type === "reasoning-delta") {
      reasoning += part.delta;
    } else if (part.type === "tool-call-delta") {
      sawTools = true;
      calls.set(part.index, part.call);
    }
  }

  if (finished === undefined) {
    throw new TypeError("LM stream ended without finish");
  }
  if (finished !== true) {
    return finished;
  }

  return {
    text,
    ...(reasoning ? { reasoning } : {}),
    ...(sawTools
      ? {
          toolCalls: [...calls.entries()]
            .sort(([left], [right]) => left - right)
            .map(([, call]) => call)
        }
      : {})
  };
}
