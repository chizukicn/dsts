import type { Context } from "../primitives/context";
import type { Example } from "../primitives/example";
import type { Module } from "../primitives/module";
import type { Metric, MetricJudgement } from "./metric";
import { toMetricJudgement } from "./metric";

export interface EvaluationExampleResult<I, L, P> {
  readonly example: Example<I, L>;
  readonly prediction?: P;
  readonly score: number;
  readonly feedback?: string;
}

export class EvaluationResult<I, L, P> {
  constructor(
    /** Mean of per-example scores (same units as the metric; conventionally `[0, 1]`). */
    readonly score: number,
    readonly results: readonly EvaluationExampleResult<I, L, P>[],
  ) {}
}

export class EvaluateError<I, L, P> extends Error {
  readonly errorCount: number;
  readonly results: readonly EvaluationExampleResult<I, L, P>[];

  constructor(
    message: string,
    options: {
      readonly errorCount: number;
      readonly results: readonly EvaluationExampleResult<I, L, P>[];
      readonly cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "EvaluateError";
    this.errorCount = options.errorCount;
    this.results = options.results;
  }
}

export interface EvaluateOptions<I, L, P> {
  readonly devset: readonly Example<I, L>[];
  readonly metric: Metric<I, L, P>;
  /** Max in-flight program calls. Default `1` (sequential). */
  readonly concurrency?: number;
  /**
   * Stop after this many program/metric failures.
   * When omitted, failures use `failureScore` and evaluation continues.
   */
  readonly maxErrors?: number;
  /** Score substituted when a program or metric throws. Default `0`. */
  readonly failureScore?: number;
}

export interface EvaluateRunOptions<I, L, P> {
  readonly context?: Context;
  readonly metric?: Metric<I, L, P>;
  readonly devset?: readonly Example<I, L>[];
  readonly concurrency?: number;
  readonly maxErrors?: number;
  readonly failureScore?: number;
}

export class Evaluate<I, L, P> {
  private readonly options: EvaluateOptions<I, L, P>;

  constructor(options: EvaluateOptions<I, L, P>) {
    this.options = options;
  }

  async run(
    program: Module<I, P>,
    runOptions?: EvaluateRunOptions<I, L, P>,
  ): Promise<EvaluationResult<I, L, P>> {
    const devset = runOptions?.devset ?? this.options.devset;
    const metric = runOptions?.metric ?? this.options.metric;
    const concurrency = runOptions?.concurrency ?? this.options.concurrency ?? 1;
    const maxErrors = runOptions?.maxErrors ?? this.options.maxErrors;
    const failureScore = runOptions?.failureScore ?? this.options.failureScore ?? 0;
    const context = runOptions?.context;

    if (devset.length === 0) {
      throw new Error("devset must contain at least one example");
    }

    const abort = new AbortController();
    const parentSignal = context?.abortSignal;
    const onParentAbort = () => abort.abort(parentSignal?.reason);
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });
    if (parentSignal?.aborted) {
      abort.abort(parentSignal.reason);
    }

    const callContext: Context | undefined = context
      ? { ...context, abortSignal: abort.signal }
      : { abortSignal: abort.signal };

    let errorCount = 0;
    let stopped: EvaluateError<I, L, P> | undefined;
    const slots: (EvaluationExampleResult<I, L, P> | undefined)[] = Array.from(
      { length: devset.length },
      () => undefined,
    );
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      for (;;) {
        if (stopped || abort.signal.aborted) {
          return;
        }
        const index = nextIndex++;
        if (index >= devset.length) {
          return;
        }
        const example = devset[index]!;
        try {
          const prediction = await program(example.inputs, callContext);
          if (stopped || abort.signal.aborted) {
            return;
          }
          const judgement = toMetricJudgement(await metric(example, prediction));
          slots[index] = rowFromJudgement(example, prediction, judgement);
        } catch (error) {
          if (abort.signal.aborted && isAbortError(error)) {
            return;
          }
          errorCount += 1;
          slots[index] = {
            example,
            score: failureScore,
          };
          if (maxErrors !== undefined && errorCount >= maxErrors) {
            const completed = slots.filter(
              (slot): slot is EvaluationExampleResult<I, L, P> => slot !== undefined,
            );
            stopped = new EvaluateError(
              `Evaluate stopped after ${errorCount} error(s) (maxErrors=${maxErrors})`,
              { errorCount, results: completed, cause: error },
            );
            abort.abort(error);
            return;
          }
        }
      }
    };

    if (!Number.isFinite(concurrency) || Math.trunc(concurrency) < 1) {
      parentSignal?.removeEventListener("abort", onParentAbort);
      throw new RangeError(`concurrency must be a positive integer, got ${concurrency}`);
    }

    try {
      const workerCount = Math.min(Math.trunc(concurrency), devset.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    } finally {
      parentSignal?.removeEventListener("abort", onParentAbort);
    }

    if (stopped) {
      throw stopped;
    }

    const results = slots.map((slot, index) => {
      if (slot === undefined) {
        throw new Error(`Evaluate missing result for example at index ${index}`);
      }
      return slot;
    });

    const total = results.reduce((sum, row) => sum + row.score, 0);
    const score = total / results.length;
    return new EvaluationResult(score, results);
  }
}

function rowFromJudgement<I, L, P>(
  example: Example<I, L>,
  prediction: P,
  judgement: MetricJudgement,
): EvaluationExampleResult<I, L, P> {
  return judgement.feedback === undefined
    ? { example, prediction, score: judgement.score }
    : { example, prediction, score: judgement.score, feedback: judgement.feedback };
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "name" in error
    && (error as { name: string }).name === "AbortError";
}
