import type { LM, LMRequest, LMResponse } from "@dsts/core";
import { env } from "node:process";
import { createOpenAICompatible, defineTool, ReAct } from "@dsts/core";
import { createMLflowExporter } from "@dsts/observability";
import { z } from "zod";

/**
 * Scripted LM for a two-turn ReAct demo:
 * 1) call both warehouse tools
 * 2) submit the summed stock
 */
function createMockLM(queue: readonly LMResponse[]): LM {
  let index = 0;
  return {
    modelId: "mock/react-demo",
    provider: "mock",
    supports: () => ["tools", "reasoning"],
    async generate(request: LMRequest): Promise<LMResponse> {
      if (!request.tools?.length) {
        throw new Error("Mock LM expected a tool-calling request");
      }
      const response = queue[index++];
      if (!response) {
        throw new Error(`Mock LM received unexpected call #${index}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
      return response;
    }
  };
}

function resolveLM(): { readonly lm: LM; readonly mode: "env" | "mock" } {
  const baseURL = env.OPENAI_BASE_URL?.trim();
  const apiKey = env.OPENAI_API_KEY?.trim();
  const model = env.OPENAI_MODEL_NAME?.trim();
  if (baseURL && apiKey && model) {
    return {
      mode: "env",
      lm: createOpenAICompatible({ baseURL, apiKey })(model, {
        supports: ["streaming", "tools", "vision", "reasoning"]
      })
    };
  }
  return {
    mode: "mock",
    lm: createMockLM([
      {
        text: "Need both warehouse counts for notebooks.",
        toolCalls: [
          { id: "call-north", name: "getNorthStock", args: JSON.stringify({ item: "notebook" }) },
          { id: "call-south", name: "getSouthStock", args: JSON.stringify({ item: "notebook" }) }
        ]
      },
      {
        text: "North 17 + south 26 = 43.",
        toolCalls: [
          { id: "call-submit", name: "submit", args: JSON.stringify({ answer: "43" }) }
        ]
      }
    ])
  };
}

const stockParameters = z.strictObject({ item: z.enum(["notebook", "pen"]) });
const northStock = { notebook: 17, pen: 12 };
const southStock = { notebook: 26, pen: 8 };

const { lm, mode } = resolveLM();
const trackingUri = env.MLFLOW_TRACKING_URI?.trim() || "http://127.0.0.1:5000";
const experimentId = env.MLFLOW_EXPERIMENT_ID?.trim() || "0";

const mlflow = createMLflowExporter({
  trackingUri,
  experimentId,
  serviceName: "dsts-mlflow-react"
});

const agent = new ReAct("question->answer", {
  maxIters: 3,
  tools: [
    defineTool("getNorthStock", {
      description: "Look up an item's stock in the north warehouse.",
      parameters: stockParameters
    }, ({ item }) => northStock[item]),
    defineTool("getSouthStock", {
      description: "Look up an item's stock in the south warehouse.",
      parameters: stockParameters
    }, ({ item }) => southStock[item])
  ]
});

async function main() {
  try {
    const prediction = await mlflow.with((context) => agent(
      { question: "How many notebooks are in stock across both warehouses?" },
      {
        ...context,
        lm,
        ...(mode === "env" ? { abortSignal: AbortSignal.timeout(60_000) } : {})
      }
    ));
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({
      mode,
      model: lm.modelId,
      answer: prediction.values,
      turns: prediction.history.map((turn) => ({
        thought: turn.nextThought?.content,
        tools: turn.results.map((result) => ({
          name: result.call.name,
          args: result.call.args,
          content: result.content,
          isError: result.isError
        }))
      })),
      mlflow: `${trackingUri.replace(/\/+$/, "")}/#/experiments/${experimentId}/traces`
    }, null, 2));
  } finally {
    await mlflow.shutdown();
  }
}

// eslint-disable-next-line antfu/no-top-level-await
await main();
