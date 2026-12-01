import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { locales } from "@/i18n/locales";
import { validationMessage } from "@/i18n/validation";
import { adapterSchema, apiKeySchema, catalogSchema, disabledObservabilitySchema, langfuseSchema, mlflowSchema, otlpSchema, playgroundConfigSchema, providerSchema } from "@/lib/config";
import { readConfig, writeConfig } from "@/lib/config-store";

export const runtime = "nodejs";

const saveSchema = z.object({
  locale: z.enum(locales).optional(),
  adapter: adapterSchema.optional(),
  models: catalogSchema(providerSchema.extend({ apiKey: apiKeySchema.optional() })),
  observability: z.discriminatedUnion("backend", [
    disabledObservabilitySchema,
    mlflowSchema,
    otlpSchema,
    langfuseSchema.extend({ secretKey: apiKeySchema.optional() })
  ])
});

export async function PUT(request: Request) {
  const t = await getTranslations("Errors");
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
    return Response.json({ error: t("jsonRequired") }, { status: 415 });
  }

  const result = saveSchema.safeParse(await request.json().catch(() => undefined));
  if (!result.success) {
    return Response.json({ error: validationMessage(t, result.error.issues[0]) }, { status: 400 });
  }

  try {
    const { locale, adapter, models, observability } = result.data;
    const previous = await readConfig();
    const providers = [];
    for (const { apiKey, ...provider } of models.providers) {
      const before = previous.models.providers.find((item) => item.id === provider.id);
      const retainedKey = before?.baseURL === provider.baseURL
        ? before.apiKey
        : undefined;
      const keyToSave = apiKey || retainedKey;
      if (!keyToSave) {
        return Response.json({
          error: t("providerKey", { provider: provider.name })
        }, { status: 400 });
      }
      providers.push({ ...provider, apiKey: keyToSave });
    }
    const before = previous.observability;
    let storedObservability;
    if (observability.backend === "langfuse") {
      const secretKey = observability.secretKey || (
        before.backend === "langfuse" && before.baseURL === observability.baseURL && before.publicKey === observability.publicKey
          ? before.secretKey
          : undefined
      );
      if (!secretKey) {
        return Response.json({ error: t("langfuseKey") }, { status: 400 });
      }
      storedObservability = { ...observability, secretKey };
    } else {
      storedObservability = observability;
    }
    const config = {
      locale: locale ?? previous.locale,
      adapter: adapter ?? previous.adapter,
      models: { providers, active: models.active },
      observability: storedObservability
    };
    await writeConfig(config);
    return Response.json(playgroundConfigSchema.parse(config));
  } catch {
    return Response.json({ error: t("saveConfig") }, { status: 500 });
  }
}
