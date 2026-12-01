import type { ToolCall } from "../primitives/tool";
import type { LM, LMDelta, LMFeature } from "./lm";

export { parseToolInput, requestWithTools } from "../primitives/tool";
export { parseImageDataURL } from "../utils/image";

const defaultFeatures = Object.freeze(["streaming", "tools", "vision"] as const satisfies readonly LMFeature[]);

export function resolveSupports(
  supports: readonly LMFeature[] | NonNullable<LM["supports"]> = defaultFeatures,
  nativeReasoning?: boolean,
): NonNullable<LM["supports"]> {
  const getFeatures = typeof supports === "function" ? supports : () => supports;
  if (nativeReasoning === undefined) {
    return getFeatures;
  }
  return (options) => {
    const features = getFeatures(options);
    if (features.includes("reasoning") === nativeReasoning) {
      return features;
    }
    return nativeReasoning
      ? [...features, "reasoning"]
      : features.filter((feature) => feature !== "reasoning");
  };
}

export type ToolStreamEvent
  = | { type: "start"; id: string; name: string }
    | { type: "delta"; id: string; delta: string }
    | { type: "complete"; call: ToolCall };

export class ToolCallStream {
  readonly #calls = new Map<string, { index: number; call: ToolCall; complete: boolean }>();

  push(event: ToolStreamEvent): Extract<LMDelta, { type: "tool-call-delta" }> {
    const id = event.type === "complete" ? event.call.id : event.id;
    const previous = this.#calls.get(id);
    if (event.type === "delta" && !previous) {
      throw new Error("Received tool arguments before the tool call");
    }
    const call = event.type === "complete"
      ? event.call
      : event.type === "start"
        ? { id, name: event.name, args: "" }
        : { ...previous!.call, args: previous!.call.args + event.delta };
    const index = previous?.index ?? this.#calls.size;
    this.#calls.set(id, { index, call, complete: event.type === "complete" });
    const inputEvent = event.type === "start"
      ? { type: "tool-input-start" as const, toolCallId: id, toolName: event.name }
      : event.type === "delta"
        ? { type: "tool-input-delta" as const, toolCallId: id, delta: event.delta }
        : { type: "tool-input-complete" as const, toolCallId: id };
    return { type: "tool-call-delta", index, call, inputEvent };
  }

  finish(): readonly ToolCall[] {
    return [...this.#calls.values()].map(({ call, complete }) => {
      if (!complete) {
        throw new Error("Model stream ended before the tool call completed");
      }
      return call;
    });
  }
}
