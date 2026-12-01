import type { CallDetails } from "@dsts/core";
import type { TraceProfile } from "../profile";
import { genAiAttributes, toolMeta } from "../profile";

const kindTypes = {
  module: "CHAIN",
  adapter: "PARSER",
  lm: "CHAT_MODEL",
  tool: "TOOL"
} satisfies Record<CallDetails["kind"], string>;

const moduleTypes: Record<string, string> = {
  Predict: "LLM",
  ReAct: "AGENT",
  ChainOfThought: "CHAIN"
};

function spanType(event: CallDetails): string {
  if (event.kind === "module") {
    return moduleTypes[event.name] ?? kindTypes.module;
  }
  if (event.kind === "adapter") {
    return event.name.endsWith(".parse") ? "PARSER" : "CHAIN";
  }
  return kindTypes[event.kind];
}

function attributes(event: CallDetails): Record<string, unknown> {
  const attrs: Record<string, unknown> = {
    "dsts.kind": event.kind,
    "mlflow.spanType": spanType(event)
  };
  const meta = event.meta;
  if (meta?.signature !== undefined) {
    attrs.signature = meta.signature;
  }
  const tool = toolMeta(event);
  if (tool) {
    attrs.name = tool.name ?? event.name;
    if (tool.description !== undefined) {
      attrs.description = tool.description;
    }
    // Schema for the tool — actual call arguments live in span inputs.
    if (tool.parameters !== undefined) {
      attrs.parameters = tool.parameters;
    }
  }
  if (event.kind === "lm") {
    attrs.model = event.model;
    attrs.model_type = meta?.modelType ?? "chat";
    attrs["mlflow.message.format"] = "dsts";
    if (event.model) {
      attrs["mlflow.llm.model"] = event.model;
    }
    if (event.provider) {
      attrs["mlflow.llm.provider"] = event.provider;
    }
    if (meta?.temperature !== undefined) {
      attrs.temperature = meta.temperature;
    }
    if (meta?.topP !== undefined) {
      attrs.top_p = meta.topP;
    }
    if (meta?.maxTokens !== undefined) {
      attrs.max_tokens = meta.maxTokens;
    }
  }
  return { ...attrs, ...genAiAttributes(event) };
}

export const mlflowProfile: TraceProfile = {
  name: "mlflow",
  inputKey: "mlflow.spanInputs",
  outputKey: "mlflow.spanOutputs",
  captureInputsOnStart: true,
  defaultCapture: true,
  spanName: (event) => event.name,
  attributes
};
