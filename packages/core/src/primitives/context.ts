import type { Adapter, ModelAdapter } from "../adapters/adapter";
import type { LM } from "../clients/lm";
import type { ModelSettings } from "../clients/model-settings";
import type { FieldStream } from "../streams/field-stream";
import type { Callback, parentCall } from "./callbacks";
import type { Example } from "./example";
import type { StartToolRun, toolRuns } from "./tool";
import type { UsageTracker } from "./usage";

export interface Context {
  /** Language model for this call (required by Predict / ReAct / ChainOfThought). */
  readonly lm?: LM;
  /** Prompt/parse adapter; defaults to JSONAdapter when omitted. */
  readonly adapter?: Adapter<any, any> | ModelAdapter<any, any>;
  /** Few-shot demos for the active signature. */
  readonly demos?: readonly Example<any, any>[];
  /** Overrides the LM's shared model settings for this call. */
  readonly modelSettings?: ModelSettings;
  /**
   * Collects LM token usage for this call tree.
   * Modules nest a child tracker automatically; pass one to aggregate across top-level calls.
   */
  readonly usageTracker?: UsageTracker;
  readonly [key: string | symbol]: unknown;
  readonly callbacks?: readonly Callback[];
  readonly [parentCall]?: string;
  readonly abortSignal?: AbortSignal;
  readonly [toolRuns]?: StartToolRun;
  readonly stream?: FieldStream;
  /** Active Predict identity for StreamListener filtering. */
  readonly predictId?: string;
}

/**
 * A reusable scope that augments {@link Context} around a unit of work,
 * then cleans up. Used by observability exporters and other lifecycle-bound
 * integrations.
 */
export interface ContextScope {
  readonly with: <T>(
    run: (context: Context) => T | PromiseLike<T>,
    context?: Context,
  ) => Promise<T>;
}

export interface ContextScopeHooks {
  /** Produce the context passed into `run`. */
  readonly enter: (context?: Context) => Context | PromiseLike<Context>;
  /**
   * Always runs after `run`.
   * `error` is set when `run` threw; omit/undefined on success.
   */
  readonly leave?: (error?: unknown) => void | PromiseLike<void>;
}

/** Build a {@link ContextScope} from enter/leave hooks. */
export function defineContextScope({ enter, leave }: ContextScopeHooks): ContextScope {
  return {
    async with(run, context) {
      let error: unknown;
      try {
        return await run(await enter(context));
      } catch (caught) {
        error = caught;
        throw caught;
      } finally {
        await leave?.(error);
      }
    }
  };
}
