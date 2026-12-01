import type { LMFeature } from "@dsts/core";
import { z } from "zod";
import { defaultLocale, locales } from "@/i18n/locales";

export const protocols = ["chat-completions", "openai-responses", "anthropic-messages"] as const;
export const adapters = ["chat", "json"] as const;
export const features = ["streaming", "tools", "reasoning", "vision"] as const satisfies readonly LMFeature[];

const baseURLSchema = z.string().trim().max(2048).url("invalidURL").refine((value) => {
  const url = URL.parse(value);
  return url && ["http:", "https:"].includes(url.protocol)
    && !url.username && !url.password && !url.search && !url.hash;
}, "invalidURL");

export const apiKeySchema = z.string().trim().max(4096).regex(/^[\x21-\x7E]*$/, "invalidKey");

const idSchema = z.string().min(1).max(64);
const modelSchema = z.object({
  id: idSchema,
  model: z.string().trim().min(1, "missingModel").max(256),
  supports: z.array(z.enum(features)).max(features.length)
});

export const providerSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1, "missingProvider").max(100),
  protocol: z.enum(protocols),
  baseURL: baseURLSchema,
  models: z.array(modelSchema).max(100)
});

export function getActiveModel<T extends ProviderConfig>(config: {
  providers: T[];
  active: ModelCatalog["active"];
}) {
  const provider = config.providers.find((item) => item.id === config.active?.providerId);
  const model = provider?.models.find((item) => item.id === config.active?.modelId);
  return provider && model ? { provider, model } : undefined;
}

export function catalogSchema<T extends z.ZodType<ProviderConfig>>(provider: T) {
  return z.object({
    providers: z.array(provider).max(50),
    active: z.object({ providerId: idSchema, modelId: idSchema }).nullable()
  }).superRefine((config, ctx) => {
    const providerIds = new Set(config.providers.map((item) => item.id));
    if (providerIds.size !== config.providers.length) {
      ctx.addIssue({ code: "custom", message: "duplicateProvider" });
    }
    for (const item of config.providers) {
      if (new Set(item.models.map((model) => model.id)).size !== item.models.length
        || new Set(item.models.map((model) => model.model)).size !== item.models.length) {
        ctx.addIssue({ code: "custom", message: "duplicateModel" });
      }
    }
    if (config.active && !getActiveModel(config)) {
      ctx.addIssue({ code: "custom", message: "invalidSelection" });
    }
  });
}

export type ProviderConfig = z.infer<typeof providerSchema>;
export type ModelConfig = z.infer<typeof modelSchema>;
export const modelCatalogSchema = catalogSchema(providerSchema);
export interface ModelCatalog { providers: ProviderConfig[]; active: { providerId: string; modelId: string } | null }
export const emptyModelCatalog: ModelCatalog = { providers: [], active: null };

export const disabledObservabilitySchema = z.object({ backend: z.literal("off") });
export const mlflowSchema = z.object({
  backend: z.literal("mlflow"),
  enabled: z.boolean(),
  trackingUri: baseURLSchema,
  experimentId: z.string().trim().max(64).regex(/^\d+$/, "experimentNumber")
});
export const langfuseSchema = z.object({
  backend: z.literal("langfuse"),
  enabled: z.boolean(),
  baseURL: baseURLSchema,
  publicKey: apiKeySchema.min(1, "publicKey").refine((key) => !key.includes(":"), "publicKey")
});
export const otlpSchema = z.object({
  backend: z.literal("otlp"),
  enabled: z.boolean(),
  baseURL: baseURLSchema
});
export const observabilitySchema = z.discriminatedUnion("backend", [disabledObservabilitySchema, mlflowSchema, langfuseSchema, otlpSchema]);
export const localeSchema = z.enum(locales).default(defaultLocale);
export const adapterSchema = z.enum(adapters).default("chat");
export type AdapterKind = (typeof adapters)[number];
export const playgroundConfigSchema = z.object({
  locale: localeSchema,
  adapter: adapterSchema,
  models: modelCatalogSchema,
  observability: observabilitySchema
});
export type PlaygroundConfig = z.infer<typeof playgroundConfigSchema>;
export const emptyConfig: PlaygroundConfig = {
  locale: defaultLocale,
  adapter: "chat",
  models: emptyModelCatalog,
  observability: { backend: "off" }
};
