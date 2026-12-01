import { env, stdout } from "node:process";
import { createOpenAICompatible, Example, JSONAdapter, Predict, Signature, streamify } from "@dsts/core";
import { z } from "zod";

const signature = Signature.with({
  instructions: "Answer the question briefly.",
  inputFields: z.object({ question: z.string().trim().min(1) }),
  outputFields: z.object({ answer: z.string().min(1) })
});

const { OPENAI_BASE_URL: baseURL, OPENAI_API_KEY: apiKey, OPENAI_MODEL_NAME: modelName } = env;
if (!baseURL?.trim() || !apiKey?.trim() || !modelName?.trim()) {
  throw new Error("Set OPENAI_BASE_URL, OPENAI_API_KEY, and OPENAI_MODEL_NAME in .env.local");
}

const compatible = createOpenAICompatible({ baseURL, apiKey });
const lm = compatible(modelName);
const qa = new Predict(signature);
const stream = streamify(qa, { listeners: ["answer"] });

for await (const event of stream(
  { question: "What is the capital of France?" },
  {
    lm,
    demos: [new Example({ question: "What is the capital of Italy?" }, { answer: "Rome" })],
    adapter: new JSONAdapter(),
    abortSignal: AbortSignal.timeout(45_000)
  }
)) {
  if (event.type === "field-delta") {
    stdout.write(event.delta);
  } else {
    stdout.write(`\nValidated answer: ${event.prediction.values.answer}\n`);
  }
}
