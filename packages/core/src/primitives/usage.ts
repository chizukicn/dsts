import type { LMUsage } from "../clients/lm";

/** Add two optional counts. Both missing → `undefined`. */
function addCount(a?: number, b?: number): number | undefined {
  if (a === undefined && b === undefined) {
    return undefined;
  }
  return (a ?? 0) + (b ?? 0);
}

/** Sum two usage records. Missing side is treated as empty. */
export function addUsage(a?: LMUsage, b?: LMUsage): LMUsage | undefined {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return {
    inputTokens: addCount(a.inputTokens, b.inputTokens) ?? 0,
    outputTokens: addCount(a.outputTokens, b.outputTokens) ?? 0,
    totalTokens: addCount(a.totalTokens, b.totalTokens) ?? 0,
    reasoningTokens: addCount(a.reasoningTokens, b.reasoningTokens),
    cachedInputTokens: addCount(a.cachedInputTokens, b.cachedInputTokens)
  };
}

/** One LM call's usage, optionally tagged with the model that produced it. */
export interface UsageEntry {
  readonly usage: LMUsage;
  readonly modelId?: string;
  readonly provider?: string;
}

export interface UsageEntryMeta {
  readonly modelId?: string;
  readonly provider?: string;
}

export interface UsageTrackerScope {
  readonly tracker: UsageTracker;
  /** Roll this scope's entries into the parent tracker. */
  readonly leave: () => void;
}

export interface UsageTracker {
  /** Record one LM call's usage. */
  readonly add: (usage: LMUsage, meta?: UsageEntryMeta) => void;
  /** Per-call usage records (order of LM calls). */
  readonly entries: () => readonly UsageEntry[];
  /** Sum of all entries on this tracker. */
  readonly total: () => LMUsage | undefined;
  /**
   * Nested scope for one module invocation.
   * Child records roll up into this tracker on {@link UsageTrackerScope.leave}.
   */
  readonly enter: () => UsageTrackerScope;
}

class UsageTrackerImpl implements UsageTracker {
  readonly #entries: UsageEntry[] = [];

  add(usage: LMUsage, meta?: UsageEntryMeta): void {
    this.#entries.push({
      usage,
      ...(meta?.modelId !== undefined ? { modelId: meta.modelId } : {}),
      ...(meta?.provider !== undefined ? { provider: meta.provider } : {})
    });
  }

  entries(): readonly UsageEntry[] {
    return this.#entries;
  }

  total(): LMUsage | undefined {
    let sum: LMUsage | undefined;
    for (const entry of this.#entries) {
      sum = addUsage(sum, entry.usage);
    }
    return sum;
  }

  enter(): UsageTrackerScope {
    const child = new UsageTrackerImpl();
    return {
      tracker: child,
      leave: () => {
        this.#entries.push(...child.#entries);
      }
    };
  }
}

export function createUsageTracker(): UsageTracker {
  return new UsageTrackerImpl();
}
