export { Adapter, type AdapterOptions, type ModelAdapter } from "./adapters/adapter";
export { ChatAdapter } from "./adapters/chat-adapter";
export { JSONAdapter } from "./adapters/json-adapter";
export {
  type LM,
  type LMCapabilityOptions,
  type LMDelta,
  type LMFeature,
  type LMRequest,
  type LMResponse,
  type LMStreamPart,
  type LMUsage,
  lmUsage,
  type Message
} from "./clients/lm";
export type { ModelSettings } from "./clients/model-settings";
export {
  createOpenAICompatible,
  type CreateOpenAICompatibleOptions,
  type OpenAICompatibleOptions,
  type OpenAICompatibleProvider,
} from "./clients/openai-compatible";
export {
  resolveSupports,
  ToolCallStream,
  type ToolStreamEvent,
} from "./clients/provider-utils";
export {
  Evaluate,
  EvaluateError,
  type EvaluateOptions,
  type EvaluateRunOptions,
  type EvaluationExampleResult,
  EvaluationResult,
} from "./evaluate/evaluate";
export {
  type Metric,
  type MetricCallContext,
  type MetricJudgement,
  type MetricOutcome,
  toMetricJudgement,
} from "./evaluate/metric";
export { exactMatch, normalizeText } from "./evaluate/metrics";
export { ChainOfThought } from "./predict/chain-of-thought";
export { Predict, type PredictOptions } from "./predict/predict";
export { ReAct, type ReActOptions, ReActPrediction, type ReActTurn, type ToolResult } from "./predict/react";
export {
  type Callback,
  type CallDetails,
  type CallEnd,
  type CallStart,
  withCallbacks
} from "./primitives/callbacks";
export type { ToolEnd, ToolInput, ToolInputStream, ToolStart } from "./primitives/callbacks";
export { Code } from "./primitives/code";
export {
  type Context,
  type ContextScope,
  type ContextScopeHooks,
  defineContextScope
} from "./primitives/context";
export { Example } from "./primitives/example";
export { History } from "./primitives/history";
export { Image } from "./primitives/image";
export {
  defineModule,
  defineSignatureModule,
  type Module,
  type ModuleInstance
} from "./primitives/module";
export { Prediction, type PredictionOptions } from "./primitives/prediction";
export { Reasoning } from "./primitives/reasoning";
export {
  defineTool,
  parseToolInput,
  promptToolParameters,
  requestWithTools,
  type Tool,
  type ToolCall,
  ToolCalls,
  type ToolOptions,
  Tools
} from "./primitives/tool";
export type { ToolDefinition } from "./primitives/tool";
export { UnsupportedToolCallingError } from "./primitives/tool";
export { TurnBudget } from "./primitives/turn-budget";
export {
  type AdapterContent,
  defineClassType,
  defineType,
  getAdapterContent,
  getClassTypeProtocol,
  isClassType,
  type TypeDefinition,
  type TypeOptions
} from "./primitives/type";
export {
  addUsage,
  createUsageTracker,
  type UsageEntry,
  type UsageEntryMeta,
  type UsageTracker,
  type UsageTrackerScope
} from "./primitives/usage";

export { schema, SignatureValidationError } from "./signatures/schema";
export type { Infer, StandardSchema, StandardSchemaIssue } from "./signatures/schema";
export { resolveSignature, Signature } from "./signatures/signature";
export type {
  Field,
  Fields,
  FieldTypes,
  FieldValues,
  ResolveSignature,
  ResolveSignatureInput,
  ResolveSignatureOutput,
  SchemaSignature,
  SignatureArg,
  SignatureDefinition,
  SignatureInput,
  SignatureOutput,
  SignatureShape
} from "./signatures/signature";
export { collectLMStream } from "./streams/collect-lm-stream";
export type {
  FieldDelta,
  FieldStream,
  StreamFieldName,
  StreamListener,
  StreamListenerInput
} from "./streams/field-stream";
export { listenerFields, matchesStreamListener, toStreamListener } from "./streams/field-stream";
export {
  type PredictionFieldNames,
  type StreamEvent,
  streamify,
  type StreamifyOptions
} from "./streams/streamify";
export { mapConcurrent } from "./utils/concurrent";
export { createIdGenerator, generateCallId, type IdGenerator } from "./utils/id";
export { parseImageDataURL } from "./utils/image";
