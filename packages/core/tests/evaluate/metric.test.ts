import { describe, expect, it } from "vitest";
import { toMetricJudgement } from "../../src/evaluate/metric";

describe("toMetricJudgement", () => {
  it("maps boolean and number outcomes", () => {
    expect(toMetricJudgement(true)).toEqual({ score: 1 });
    expect(toMetricJudgement(false)).toEqual({ score: 0 });
    expect(toMetricJudgement(0.75)).toEqual({ score: 0.75 });
  });

  it("passes through MetricJudgement feedback", () => {
    expect(toMetricJudgement({ score: 0.5, feedback: "close" })).toEqual({
      score: 0.5,
      feedback: "close",
    });
  });

  it("rejects non-finite scores", () => {
    expect(() => toMetricJudgement(Number.NaN)).toThrow(/finite/);
    expect(() => toMetricJudgement({ score: Number.POSITIVE_INFINITY })).toThrow(/finite/);
  });
});
