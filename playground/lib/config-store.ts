import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { z } from "zod";
import { defaultLocale } from "@/i18n/locales";
import { adapterSchema, apiKeySchema, catalogSchema, disabledObservabilitySchema, langfuseSchema, localeSchema, mlflowSchema, otlpSchema, providerSchema } from "@/lib/config";

const storeDir = resolve(process.cwd(), ".store");
const settingsPath = resolve(storeDir, "settings.json");

const storedProviderSchema = providerSchema.extend({ apiKey: apiKeySchema.min(1) });
const storedObservabilitySchema = z.discriminatedUnion("backend", [
  disabledObservabilitySchema,
  mlflowSchema,
  otlpSchema,
  langfuseSchema.extend({ secretKey: apiKeySchema.min(1) })
]);
const storedConfigSchema = z.object({
  locale: localeSchema,
  adapter: adapterSchema,
  models: catalogSchema(storedProviderSchema),
  observability: storedObservabilitySchema
});
export type StoredProvider = ReturnType<typeof storedProviderSchema.parse>;
export type StoredObservability = z.infer<typeof storedObservabilitySchema>;
type StoredConfig = z.infer<typeof storedConfigSchema>;

export async function readConfig(): Promise<StoredConfig> {
  try {
    return storedConfigSchema.parse(JSON.parse(await readFile(settingsPath, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        locale: defaultLocale,
        adapter: "chat",
        models: { providers: [], active: null },
        observability: { backend: "off" }
      };
    }
    throw error;
  }
}

export async function writeConfig(config: StoredConfig): Promise<void> {
  await mkdir(storeDir, { recursive: true });
  const tempPath = resolve(storeDir, `settings.${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await rename(tempPath, settingsPath);
  } finally {
    await rm(tempPath, { force: true });
  }
}
