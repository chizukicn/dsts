import type { LMUsage } from "../clients/lm";

export interface PredictionOptions {
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly lmUsage?: LMUsage;
}

export class Prediction<O> {
  readonly values: Readonly<O>;
  readonly meta?: Readonly<Record<string, unknown>>;
  #lmUsage?: LMUsage;

  constructor(values: Readonly<O>, options?: PredictionOptions) {
    this.values = values;
    this.meta = options?.meta;
    this.#lmUsage = options?.lmUsage;
  }

  get lmUsage(): LMUsage | undefined {
    return this.#lmUsage;
  }

  /** Fill usage once when a module scope closes. No-op if already set or usage is missing. */
  attachLmUsage(usage: LMUsage | undefined): this {
    if (usage !== undefined && this.#lmUsage === undefined) {
      this.#lmUsage = usage;
    }
    return this;
  }
}
