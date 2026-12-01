import type { Context } from "./context";
import { generateCallId } from "../utils/id";

export interface CallDetails {
  readonly kind: "module" | "adapter" | "lm" | "tool";
  readonly name: string;
  readonly input?: unknown;
  readonly model?: string;
  readonly provider?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface CallStart extends CallDetails {
  readonly id: string;
  readonly parentId?: string;
  readonly startedAt: number;
}

export type CallEnd = CallStart & { readonly endedAt: number } & (
  | { readonly status: "success"; readonly output: unknown }
  | { readonly status: "error"; readonly error: unknown }
);

export type ToolInput = Readonly<Record<string, unknown>>;

export interface ToolInputStream {
  /** Raw argument fragments for this subscriber. */
  readonly deltas: AsyncIterable<string>;
  /** Complete parsed arguments. Rejects if input collection or parsing fails. */
  readonly ready: Promise<ToolInput>;
}

export interface ToolStart extends CallStart {
  readonly kind: "tool";
  readonly toolCallId: string;
  readonly index?: number;
  readonly input: ToolInputStream;
}

export type ToolEnd = CallEnd & {
  readonly kind: "tool";
  readonly toolCallId: string;
  readonly input?: ToolInput;
};

type Hook<Event> = (event: Event) => void | Promise<void>;

export interface Callback {
  readonly onModuleStart?: Hook<CallStart>;
  readonly onModuleEnd?: Hook<CallEnd>;
  readonly onAdapterStart?: Hook<CallStart>;
  readonly onAdapterEnd?: Hook<CallEnd>;
  readonly onLMStart?: Hook<CallStart>;
  readonly onLMEnd?: Hook<CallEnd>;
  readonly onToolStart?: Hook<ToolStart>;
  readonly onToolEnd?: Hook<ToolEnd>;
}

export const parentCall = Symbol("dsts.parentCall");

export async function notifyCallbacks(context: Context | undefined, invoke: (callback: Callback) => void | Promise<void>): Promise<void> {
  if (context?.callbacks?.length) {
    await Promise.allSettled(context.callbacks.map(async (callback) => invoke(callback)));
  }
}

const runHooks = {
  module: ["onModuleStart", "onModuleEnd"],
  adapter: ["onAdapterStart", "onAdapterEnd"],
  lm: ["onLMStart", "onLMEnd"]
} as const;

export async function withCallbacks<T>(
  context: Context | undefined,
  details: CallDetails & { readonly kind: Exclude<CallDetails["kind"], "tool"> },
  run: (context?: Context) => T | PromiseLike<T>,
): Promise<T> {
  if (!context?.callbacks?.length) {
    return run(context);
  }
  const [start, end] = runHooks[details.kind];
  const event = startCall(context, details);
  await notifyCallbacks(context, (callback) => callback[start]?.(event));
  let output: T;
  try {
    output = await run({ ...context, [parentCall]: event.id });
  } catch (error) {
    const failed = { ...event, endedAt: Date.now(), status: "error", error } as const;
    await notifyCallbacks(context, (callback) => callback[end]?.(failed));
    throw error;
  }
  const completed = { ...event, endedAt: Date.now(), status: "success", output } as const;
  await notifyCallbacks(context, (callback) => callback[end]?.(completed));
  return output;
}

function startCall(context: Context, details: CallDetails): CallStart {
  return { ...details, id: generateCallId(), parentId: context[parentCall], startedAt: Date.now() };
}
