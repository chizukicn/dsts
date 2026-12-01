import type {
  ResolveSignatureInput,
  ResolveSignatureOutput,
  Signature,
  SignatureArg,
  SignatureShape
} from "../signatures/signature";
import type { Context } from "./context";
import { resolveSignature } from "../signatures/signature";
import { withCallbacks } from "./callbacks";
import { Prediction } from "./prediction";
import { createUsageTracker } from "./usage";

export interface Module<I, O> {
  (inputs: I, context?: Context): Promise<O>;
  /** Execute without callbacks for this invocation and its descendants. */
  readonly forward: (inputs: I, context?: Context) => Promise<O>;
}

export type ModuleInstance<I, O, Properties extends object> = Module<I, O> & Properties;

interface ModuleDefinition<I, O, Properties extends object> {
  readonly name: string;
  readonly forward: (inputs: I, context?: Context) => O | PromiseLike<O>;
  readonly properties?: Properties;
  /** Semantic metadata exposed to observability backends. */
  readonly meta?: Readonly<Record<string, unknown>>;
}

/** Resolve shorthand while exposing a single Signature type to generic module setups. */
export function resolveModuleSignature<const S extends SignatureArg>(signature: S) {
  return resolveSignature(signature) as Signature<ResolveSignatureInput<S>, ResolveSignatureOutput<S>>;
}

/**
 * Like {@link defineModule}, but the first constructor argument is a {@link Signature}
 * or string shorthand — resolved before `setup` runs.
 *
 * Assert the result to a dual-overload constructor (`Signature | string`) so callers
 * keep precise I/O inference; TypeScript cannot derive those overloads from `setup` alone.
 */
export function defineSignatureModule<
  Rest extends unknown[],
  I extends SignatureShape,
  O extends SignatureShape,
  Input,
  Output,
  Properties extends object = Record<never, never>,
>(
  setup: (
    signature: Signature<I, O>,
    ...rest: Rest
  ) => ModuleDefinition<Input, Output, Properties>,
): new (signature: SignatureArg, ...rest: Rest) => ModuleInstance<Input, Output, Properties> {
  return defineModule((signature: SignatureArg, ...rest: Rest) =>
    setup(resolveSignature(signature) as Signature<I, O>, ...rest),
  );
}

export function defineModule<Args extends unknown[], I, O>(
  setup: (...args: Args) => ModuleDefinition<I, O, never>,
): new (...args: Args) => Module<I, O>;
export function defineModule<Args extends unknown[], I, O, Properties extends object = Record<never, never>>(
  setup: (...args: Args) => ModuleDefinition<I, O, Properties>,
): new (...args: Args) => ModuleInstance<I, O, Properties>;
export function defineModule<I, O>(
  definition: ModuleDefinition<I, O, never>,
): new () => Module<I, O>;
export function defineModule<I, O, Properties extends object = Record<never, never>>(
  definition: ModuleDefinition<I, O, Properties>,
): new () => ModuleInstance<I, O, Properties>;
export function defineModule<Args extends unknown[], I, O, Properties extends object>(
  definition: ModuleDefinition<I, O, Properties> | ((...args: Args) => ModuleDefinition<I, O, Properties>),
): new (...args: Args) => Module<I, O> & Properties {
  class DefinedModule {
    constructor(...args: Args) {
      const module = createModule(typeof definition === "function" ? definition(...args) : definition);
      return Object.setPrototypeOf(module, new.target.prototype);
    }
  }
  Object.setPrototypeOf(DefinedModule.prototype, Function.prototype);
  return DefinedModule as new (...args: Args) => Module<I, O> & Properties;
}

async function withModuleUsage<T>(
  context: Context | undefined,
  run: (context?: Context) => T | PromiseLike<T>,
): Promise<T> {
  const parent = context?.usageTracker;
  const nested = parent?.enter();
  const tracker = nested?.tracker ?? createUsageTracker();
  try {
    const output = await run({ ...context, usageTracker: tracker });
    if (output instanceof Prediction) {
      output.attachLmUsage(tracker.total());
    }
    return output;
  } finally {
    nested?.leave();
  }
}

function createModule<I, O, Properties extends object>(
  { name, forward, properties, meta }: ModuleDefinition<I, O, Properties>,
): Module<I, O> & Properties {
  const invoke = (inputs: I, context?: Context) =>
    withModuleUsage(context, (scoped) =>
      withCallbacks(scoped, {
        kind: "module",
        name,
        input: inputs,
        ...(meta ? { meta } : {})
      }, (scope) => forward(inputs, scope)));
  return Object.assign(invoke, properties, {
    async forward(inputs: I, context?: Context) {
      return forward(inputs, context?.callbacks ? { ...context, callbacks: undefined } : context);
    }
  });
}
