import { describe, expect, it, vi } from "vitest";
import { Evaluate, EvaluateError } from "../../src/evaluate/evaluate";
import { exactMatch } from "../../src/evaluate/metrics";
import { Example } from "../../src/primitives/example";
import { defineModule } from "../../src/primitives/module";
import { Prediction } from "../../src/primitives/prediction";

interface In { question: string }
type Out = Prediction<{ answer: string }>;

function stubProgram(answers: Record<string, string> | ((question: string) => string | Promise<string>)) {
  return new (defineModule({
    name: "StubProgram",
    async forward(inputs: In): Promise<Out> {
      const answer = typeof answers === "function"
        ? await answers(inputs.question)
        : answers[inputs.question];
      if (answer === undefined) {
        throw new Error(`no answer for ${inputs.question}`);
      }
      return new Prediction({ answer });
    },
  }))();
}

describe("evaluate", () => {
  const devset = [
    new Example({ question: "1+1" }, { answer: "2" }),
    new Example({ question: "2+2" }, { answer: "4" }),
    new Example({ question: "3+3" }, { answer: "6" }),
  ];

  it("aggregates mean score in [0, 1]", async () => {
    const program = stubProgram({ "1+1": "2", "2+2": "4", "3+3": "wrong" });
    const evaluate = new Evaluate({
      devset,
      metric: exactMatch("answer"),
    });
    const result = await evaluate.run(program);
    expect(result.score).toBeCloseTo(2 / 3);
    expect(result.results).toHaveLength(3);
    expect(result.results.map((row) => row.score)).toEqual([1, 1, 0]);
  });

  it("accepts MetricJudgement and keeps feedback on rows", async () => {
    const program = stubProgram({ "1+1": "2", "2+2": "4", "3+3": "6" });
    const evaluate = new Evaluate({
      devset: devset.slice(0, 1),
      metric: () => ({ score: 0.8, feedback: "almost" }),
    });
    const result = await evaluate.run(program);
    expect(result.score).toBe(0.8);
    expect(result.results[0]?.feedback).toBe("almost");
  });

  it("accepts two-arg metrics and optional call context metrics", async () => {
    const program = stubProgram({ "1+1": "2" });
    const twoArg = new Evaluate({
      devset: [devset[0]!],
      metric: (example, prediction: Out) =>
        example.labels.answer === prediction.values.answer,
    });
    const withCall = new Evaluate({
      devset: [devset[0]!],
      metric: (_example, _prediction, call) => call === undefined,
    });
    expect((await twoArg.run(program)).score).toBe(1);
    expect((await withCall.run(program)).score).toBe(1);
  });

  it("runs with concurrency while preserving result order", async () => {
    const seen: string[] = [];
    const answers: Record<string, string> = { "1+1": "2", "2+2": "4", "3+3": "6" };
    const program = stubProgram(async (question) => {
      seen.push(question);
      await new Promise((resolve) => setTimeout(resolve, question === "1+1" ? 20 : 1));
      return answers[question]!;
    });
    const evaluate = new Evaluate({
      devset,
      metric: exactMatch("answer"),
      concurrency: 3,
    });
    const result = await evaluate.run(program);
    expect(result.results.map((row) => row.example.inputs.question)).toEqual([
      "1+1",
      "2+2",
      "3+3",
    ]);
    expect(result.score).toBe(1);
    expect(seen).toHaveLength(3);
  });

  it("uses failureScore when the program throws", async () => {
    const program = stubProgram({ "1+1": "2" });
    const evaluate = new Evaluate({
      devset,
      metric: exactMatch("answer"),
      failureScore: 0.25,
    });
    const result = await evaluate.run(program);
    expect(result.results.map((row) => row.score)).toEqual([1, 0.25, 0.25]);
    expect(result.results[1]?.prediction).toBeUndefined();
    expect(result.score).toBeCloseTo((1 + 0.25 + 0.25) / 3);
  });

  it("stops after maxErrors", async () => {
    const forward = vi.fn(async (inputs: In) => {
      throw new Error(`fail ${inputs.question}`);
    });
    const program = new (defineModule({
      name: "AlwaysFail",
      forward,
    }))();
    const evaluate = new Evaluate({
      devset,
      metric: exactMatch("answer"),
      maxErrors: 1,
      concurrency: 1,
    });
    await expect(evaluate.run(program)).rejects.toBeInstanceOf(EvaluateError);
    expect(forward).toHaveBeenCalledTimes(1);
  });

  it("rejects an empty devset", async () => {
    const evaluate = new Evaluate<In, { answer: string }, Out>({
      devset: [],
      metric: exactMatch("answer"),
    });
    await expect(evaluate.run(stubProgram({}))).rejects.toThrow(/devset/);
  });
});
