import type { TraceProfile } from "../profile";
import { flattenMeta, genAiAttributes } from "../profile";

export const otlpProfile: TraceProfile = {
  name: "otlp",
  inputKey: "dsts.input",
  outputKey: "dsts.output",
  spanName: (event) => event.name,
  attributes: (event) => ({
    "dsts.kind": event.kind,
    ...flattenMeta(event),
    ...genAiAttributes(event)
  })
};
