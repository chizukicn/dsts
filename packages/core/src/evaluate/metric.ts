import type { Example } from "../primitives/example";

/**
 * Extra inputs optimizers may pass when scoring.
 * `Evaluate` leaves this undefined; plain `(example, prediction) => …` metrics stay valid.
 */
export interface MetricCallContext {
  readonly trace?: readonly unknown[];
  readonly predName?: string;
  readonly predTrace?: readonly unknown[];
  readonly programTrace?: readonly unknown[];
}

/**
 * Canonical metric return shape.
 * `score` is conventionally in `[0, 1]`; `feedback` is ignored by Evaluate and reserved for reflective optimizers.
 */
export interface MetricJudgement {
  readonly score: number;
  readonly feedback?: string;
}

/** Values a metric may return; use {@link toMetricJudgement} to normalize. */
export type MetricOutcome = boolean | number | MetricJudgement;

/**
 * Scores one example/prediction pair.
 * The optional third argument is a context object (not expanding positionals) for future optimizers.
 */
export type Metric<I, L, P> = (
  example: Example<I, L>,
  prediction: P,
  call?: MetricCallContext,
) => MetricOutcome | PromiseLike<MetricOutcome>;

export function toMetricJudgement(outcome: MetricOutcome): MetricJudgement {
  if (typeof outcome === "boolean") {
    return { score: outcome ? 1 : 0 };
  }
  if (typeof outcome === "number") {
    if (!Number.isFinite(outcome)) {
      throw new TypeError(`Metric score must be a finite number, got ${outcome}`);
    }
    return { score: outcome };
  }
  if (outcome && typeof outcome === "object" && typeof outcome.score === "number") {
    if (!Number.isFinite(outcome.score)) {
      throw new TypeError(`Metric score must be a finite number, got ${outcome.score}`);
    }
    return outcome.feedback === undefined
      ? { score: outcome.score }
      : { score: outcome.score, feedback: outcome.feedback };
  }
  throw new TypeError(
    `Metric must return boolean | number | MetricJudgement, got ${String(outcome)}`,
  );
}
