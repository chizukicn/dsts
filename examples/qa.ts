import { env } from "node:process";
import { createOpenAICompatible, Example, JSONAdapter, Predict, Signature } from "@dsts/core";

const signature = Signature.with("question:str -> answer:str").with({
  instructions: "Answer the question briefly."
});

const { OPENAI_BASE_URL: baseURL, OPENAI_API_KEY: apiKey, OPENAI_MODEL_NAME: modelName } = env;
if (!baseURL?.trim() || !apiKey?.trim() || !modelName?.trim()) {
  throw new Error("Set OPENAI_BASE_URL, OPENAI_API_KEY, and OPENAI_MODEL_NAME in .env.local");
}

const compatible = createOpenAICompatible({ baseURL, apiKey });
const lm = compatible(modelName);
const qa = new Predict(signature);

// eslint-disable-next-line antfu/no-top-level-await
const prediction = await qa(
  { question: "What is the capital of France?" },
  {
    lm,
    demos: [new Example({ question: "What is the capital of Italy?" }, { answer: "Rome" })],
    adapter: new JSONAdapter(),
    abortSignal: AbortSignal.timeout(45_000)
  }
);
// eslint-disable-next-line no-console
console.log(prediction.values.answer);
