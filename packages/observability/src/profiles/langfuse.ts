import type { CallDetails } from "@dsts/core";
import type { TraceProfile } from "../profile";
import { flattenMeta, genAiAttributes } from "../profile";

const observationTypes = {
  module: "chain",
  adapter: "span",
  lm: "generation",
  tool: "tool"
} satisfies Record<CallDetails["kind"], string>;

export const langfuseProfile: TraceProfile = {
  name: "langfuse",
  inputKey: "langfuse.observation.input",
  outputKey: "langfuse.observation.output",
  spanName: (event) => event.name,
  attributes: (event) => ({
    "dsts.kind": event.kind,
    "langfuse.observation.type": observationTypes[event.kind],
    ...flattenMeta(event),
    ...genAiAttributes(event)
  })
};
