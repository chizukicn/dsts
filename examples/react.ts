import { env } from "node:process";
import { createOpenAICompatible, defineTool, ReAct, schema, Signature } from "@dsts/core";
import { z } from "zod";

const { OPENAI_BASE_URL: baseURL, OPENAI_API_KEY: apiKey, OPENAI_MODEL_NAME: modelName } = env;
if (!baseURL?.trim() || !apiKey?.trim() || !modelName?.trim()) {
  throw new Error("Set OPENAI_BASE_URL, OPENAI_API_KEY, and OPENAI_MODEL_NAME in .env.local");
}

const signature = Signature.with({
  instructions: "Call both warehouse tools in the same turn. Add their reported stocks together, then submit the total.",
  inputFields: schema.object({ question: schema.string("User's question") }),
  outputFields: schema.object({ totalStock: schema.number("Assistant's answer") })
});

const compatible = createOpenAICompatible({ baseURL, apiKey });
const lm = compatible(modelName, {
  supports: ["streaming", "tools", "vision", "reasoning"]
});
const stockParameters = z.strictObject({ item: z.enum(["notebook", "pen"]) });
const northStock = { notebook: 17, pen: 12 };
const southStock = { notebook: 26, pen: 8 };

const agent = new ReAct(signature, {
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

// eslint-disable-next-line antfu/no-top-level-await
const prediction = await agent(
  { question: "How many notebooks are in stock across both warehouses?" },
  { lm, abortSignal: AbortSignal.timeout(45_000) }
);

// eslint-disable-next-line no-console
console.log(JSON.stringify({ answer: prediction.values, history: prediction.history }, null, 2));
