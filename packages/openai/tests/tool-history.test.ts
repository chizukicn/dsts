import { defineTool, ReAct, schema } from "@dsts/core";
import { expect, it } from "vitest";
import { createOpenAI } from "../src/index";

it("replays tool outputs with the provider call IDs before requesting submit", async () => {
  const requests: { input: unknown[] }[] = [];
  const lm = createOpenAI({
    apiKey: "test",
    fetch: async (_input, init) => {
      requests.push(JSON.parse(String(init?.body)));
      const first = requests.length === 1;
      return Response.json({
        status: "completed",
        output: [{
          type: "function_call",
          call_id: first ? "provider-lookup" : "provider-submit",
          name: first ? "lookup" : "submit",
          arguments: first ? JSON.stringify({ query: "capital" }) : JSON.stringify({ answer: "Paris" })
        }]
      });
    }
  })("mock", { supports: ["tools"] });
  const lookup = defineTool("lookup", {
    description: "Look up a fact",
    parameters: schema.object({ query: schema.string() })
  }, () => "Paris");
  const react = new ReAct("question -> answer", { tools: [lookup] });

  const result = await react({ question: "Capital?" }, { lm });
  expect(result.values.answer).toBe("Paris");
  expect(requests[1]?.input).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "function_call", call_id: "provider-lookup" }),
    { type: "function_call_output", call_id: "provider-lookup", output: JSON.stringify("Paris") }
  ]));
});
