import type { ModelConfig } from "@/lib/config";
import type { StoredProvider } from "@/lib/config-store";
import { createAnthropic } from "@dsts/anthropic";
import { createOpenAICompatible } from "@dsts/core";
import { createOpenAI } from "@dsts/openai";

export function getLm({ protocol, baseURL, apiKey }: StoredProvider, { model, supports }: ModelConfig) {
  const reasoning = supports.includes("reasoning");
  if (protocol === "anthropic-messages") {
    return createAnthropic({ apiKey, authToken: null, baseURL })(model, {
      supports,
      ...(reasoning ? { thinking: { type: "adaptive" } } : {})
    });
  }

  if (protocol === "openai-responses") {
    return createOpenAI({ baseURL, apiKey })(model, { supports, reasoning });
  }
  return createOpenAICompatible({ baseURL, apiKey })(model, { supports });
}
