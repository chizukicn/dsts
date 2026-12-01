"use client";

import type { Locale } from "@/i18n/locales";
import type { ModelConfig, PlaygroundConfig, ProviderConfig } from "@/lib/config";
import { ActivityIcon, LanguagesIcon, ServerIcon, Settings2Icon } from "lucide-react";
import { nanoid } from "nanoid";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { languageNames, locales } from "@/i18n/locales";
import { validationMessage } from "@/i18n/validation";
import { features, playgroundConfigSchema, protocols } from "@/lib/config";

const protocolLabels = {
  "chat-completions": "OpenAI-compatible Chat Completions",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages"
} satisfies Record<ProviderConfig["protocol"], string>;

type ProviderDraft = ProviderConfig & { apiKey?: string };
type ObservabilityDraft = PlaygroundConfig["observability"] & { secretKey?: string };

const observabilityDefaults = {
  off: { backend: "off" },
  mlflow: { backend: "mlflow", enabled: true, trackingUri: "http://127.0.0.1:5000", experimentId: "0" },
  langfuse: { backend: "langfuse", enabled: true, baseURL: "", publicKey: "" },
  otlp: { backend: "otlp", enabled: true, baseURL: "http://127.0.0.1:4318" }
} satisfies Record<ObservabilityDraft["backend"], ObservabilityDraft>;

const backendOptions = [
  { value: "mlflow", label: "MLflow" },
  { value: "langfuse", label: "Langfuse" },
  { value: "otlp", label: "OpenTelemetry · OTLP/HTTP" }
];

function ConfigSelect({ label, value, options, disabled, onChange }: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} disabled={disabled || options.length === 0} onValueChange={onChange}>
      <SelectTrigger className="min-w-0" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Settings({ config, disabled, onSave }: {
  config: PlaygroundConfig;
  disabled: boolean;
  onSave: (config: PlaygroundConfig) => void;
}) {
  const t = useTranslations("Settings");
  const errors = useTranslations("Errors");
  const router = useRouter();
  const catalog = config.models;
  const [open, setOpen] = useState(false);
  const [locale, setLocale] = useState(config.locale);
  const [providers, setProviders] = useState<ProviderDraft[]>(catalog.providers);
  const [observability, setObservability] = useState<ObservabilityDraft>(config.observability);
  const [section, setSection] = useState<"models" | "observability" | "language">("models");
  const [providerId, setProviderId] = useState("");
  const [modelId, setModelId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const provider = providers.find((item) => item.id === providerId);
  const model = provider?.models.find((item) => item.id === modelId);
  const previous = catalog.providers.find((item) => item.id === providerId);
  const needsKey = !previous || previous.baseURL !== provider?.baseURL.trim();

  function selectProvider(id: string, items = providers) {
    setProviderId(id);
    const selected = items.find((item) => item.id === id);
    setModelId(selected?.models.find((item) => id === catalog.active?.providerId && item.id === catalog.active.modelId)?.id
      ?? selected?.models[0]?.id ?? "");
  }

  function updateProvider(changes: Partial<ProviderDraft>) {
    setProviders((items) => items.map((item) => item.id === providerId ? { ...item, ...changes } : item));
  }

  function updateModel(changes: Partial<ModelConfig>) {
    if (provider) {
      updateProvider({ models: provider.models.map((item) => item.id === modelId ? { ...item, ...changes } : item) });
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (saving) {
          return;
        }
        setProviders(catalog.providers);
        setObservability(config.observability);
        setLocale(config.locale);
        if (nextOpen) {
          selectProvider(catalog.active?.providerId ?? catalog.providers[0]?.id ?? "", catalog.providers);
          setError("");
        }
        setOpen(nextOpen);
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled} size="sm" variant="outline">
          <Settings2Icon className="size-4" />
          {t("title")}
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[min(46rem,calc(100dvh_-_1.5rem))] w-[min(56rem,calc(100%_-_1.5rem))] max-w-none flex-col gap-0 overflow-hidden rounded-xl p-0"
      >
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12 text-left sm:px-6">
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-1"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            if (saving) {
              return;
            }
            const active = provider && model ? { providerId, modelId } : catalog.active;
            const selection = providers.some((item) => item.id === active?.providerId && item.models.some((entry) => entry.id === active.modelId))
              ? active
              : null;
            const draft = { locale, adapter: config.adapter, models: { providers, active: selection }, observability };
            const result = playgroundConfigSchema.safeParse(draft);
            if (!result.success) {
              setSection(result.error.issues[0]?.path[0] === "observability" ? "observability" : "models");
              setError(validationMessage(errors, result.error.issues[0]));
              return;
            }
            setSaving(true);
            setError("");
            try {
              const response = await fetch("/api/config", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(draft)
              });
              const payload = await response.json();
              if (!response.ok) {
                setError(payload.error || errors("saveRetry"));
                return;
              }
              const saved = playgroundConfigSchema.parse(payload);
              onSave(saved);
              setProviders(saved.models.providers);
              setObservability(saved.observability);
              setOpen(false);
              if (saved.locale !== config.locale) {
                router.refresh();
              }
            } catch {
              setError(errors("saveRetry"));
            } finally {
              setSaving(false);
            }
          }}
        >
          <nav className="flex w-23 shrink-0 flex-col gap-1 overflow-y-auto border-r bg-muted/40 p-2 sm:w-48 sm:p-3" aria-label={t("sections")}>
            <Button
              type="button"
              size="sm"
              className="h-auto min-h-8 justify-start whitespace-normal px-2 text-left"
              aria-pressed={section === "models"}
              variant={section === "models" ? "secondary" : "ghost"}
              onClick={() => setSection("models")}
            >
              <ServerIcon className="hidden size-4 sm:block" />
              {t("models")}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-auto min-h-8 justify-start whitespace-normal px-2 text-left"
              aria-pressed={section === "observability"}
              variant={section === "observability" ? "secondary" : "ghost"}
              onClick={() => setSection("observability")}
            >
              <ActivityIcon className="hidden size-4 sm:block" />
              {t("observability")}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-auto min-h-8 justify-start whitespace-normal px-2 text-left"
              aria-pressed={section === "language"}
              variant={section === "language" ? "secondary" : "ghost"}
              onClick={() => setSection("language")}
            >
              <LanguagesIcon className="hidden size-4 sm:block" />
              {t("language")}
            </Button>
          </nav>
          <div className="flex min-w-0 flex-1 flex-col">
            <div key={section} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-3 sm:p-6">
              {section === "models" && (
                <fieldset disabled={saving} className="grid min-w-0 gap-3 rounded-md border p-3">
                  <legend className="px-1 text-sm font-semibold">{t("providers")}</legend>
                  <div className="flex gap-2">
                    <ConfigSelect
                      label={t("chooseProvider")}
                      value={providerId}
                      disabled={saving}
                      onChange={(id) => selectProvider(id)}
                      options={providers.map((item) => ({ value: item.id, label: item.name || t("unnamedProvider") }))}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={t("addProvider")}
                      onClick={() => {
                        const id = nanoid();
                        const items: ProviderDraft[] = [...providers, { id, name: "", protocol: "chat-completions", baseURL: "", models: [] }];
                        setProviders(items);
                        selectProvider(id, items);
                      }}
                    >
                      {t("add")}
                    </Button>
                  </div>
                  {provider && (
                    <>
                      <label className="grid gap-1 text-sm">
                        {t("name")}
                        <Input maxLength={100} value={provider.name} onChange={(event) => updateProvider({ name: event.target.value })} />
                      </label>
                      <div className="grid gap-1 text-sm">
                        <span>{t("protocol")}</span>
                        <ConfigSelect
                          label={t("protocol")}
                          value={provider.protocol}
                          disabled={saving}
                          options={protocols.map((value) => ({ value, label: protocolLabels[value] }))}
                          onChange={(value) => updateProvider({ protocol: value as ProviderConfig["protocol"] })}
                        />
                      </div>
                      <label className="grid gap-1 text-sm">
                        {t("baseURL")}
                        <Input
                          type="url"
                          maxLength={2048}
                          value={provider.baseURL}
                          placeholder={provider.protocol === "anthropic-messages" ? "https://api.anthropic.com" : "https://api.openai.com/v1"}
                          onChange={(event) => updateProvider({ baseURL: event.target.value })}
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        {t("apiKey")}
                        <Input
                          type="password"
                          autoComplete="off"
                          maxLength={4096}
                          value={provider.apiKey ?? ""}
                          placeholder={needsKey ? t("enterKey") : t("keepKey")}
                          onChange={(event) => updateProvider({ apiKey: event.target.value })}
                        />
                      </label>
                      <Button
                        className="justify-self-start"
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const items = providers.filter((item) => item.id !== providerId);
                          setProviders(items);
                          selectProvider(items[0]?.id ?? "", items);
                        }}
                      >
                        {t("removeProvider")}
                      </Button>
                    </>
                  )}
                </fieldset>
              )}

              {section === "models" && provider && (
                <fieldset disabled={saving} className="grid min-w-0 gap-3 rounded-md border p-3">
                  <legend className="px-1 text-sm font-semibold">{t("model")}</legend>
                  <div className="flex gap-2">
                    <ConfigSelect
                      label={t("chooseModel")}
                      value={modelId}
                      disabled={saving}
                      onChange={setModelId}
                      options={provider.models.map((item) => ({ value: item.id, label: item.model || t("unnamedModel") }))}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={t("addModel")}
                      onClick={() => {
                        const id = nanoid();
                        updateProvider({ models: [...provider.models, { id, model: "", supports: ["streaming", "vision"] }] });
                        setModelId(id);
                      }}
                    >
                      {t("add")}
                    </Button>
                  </div>
                  {model && (
                    <>
                      <label className="grid gap-1 text-sm">
                        {t("modelId")}
                        <Input maxLength={256} value={model.model} onChange={(event) => updateModel({ model: event.target.value })} />
                      </label>
                      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <legend className="mb-2 text-sm font-medium">{t("capabilities")}</legend>
                        {features.map((feature) => (
                          <label key={feature} className="flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={model.supports.includes(feature)}
                              onChange={(event) => updateModel({
                                supports: event.target.checked ? [...model.supports, feature] : model.supports.filter((value) => value !== feature)
                              })}
                            />
                            {t(feature)}
                          </label>
                        ))}
                      </fieldset>
                      <Button
                        className="justify-self-start"
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const models = provider.models.filter((item) => item.id !== modelId);
                          updateProvider({ models });
                          setModelId(models[0]?.id ?? "");
                        }}
                      >
                        {t("removeModel")}
                      </Button>
                    </>
                  )}
                </fieldset>
              )}

              {section === "observability" && (
                <fieldset disabled={saving} className="grid min-w-0 gap-3 rounded-md border p-3">
                  <legend className="px-1 text-sm font-semibold">{t("traceBackend")}</legend>
                  <ConfigSelect
                    label={t("chooseBackend")}
                    value={observability.backend}
                    disabled={saving}
                    options={[{ value: "off", label: t("off") }, ...backendOptions]}
                    onChange={(value) => setObservability(
                      value === config.observability.backend
                        ? config.observability
                        : observabilityDefaults[value as ObservabilityDraft["backend"]]
                    )}
                  />
                  {observability.backend !== "off" && (
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={observability.enabled}
                        onChange={(event) => setObservability({ ...observability, enabled: event.target.checked })}
                      />
                      {t("exportTraces")}
                    </label>
                  )}
                  {observability.backend === "mlflow" && (
                    <>
                      <label className="grid gap-1 text-sm">
                        {t("trackingUri")}
                        <Input
                          type="url"
                          value={observability.trackingUri}
                          onChange={(event) => setObservability({ ...observability, trackingUri: event.target.value })}
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        {t("experimentId")}
                        <Input
                          inputMode="numeric"
                          value={observability.experimentId}
                          onChange={(event) => setObservability({ ...observability, experimentId: event.target.value })}
                        />
                      </label>
                    </>
                  )}
                  {(observability.backend === "langfuse" || observability.backend === "otlp") && (
                    <label className="grid gap-1 text-sm">
                      {observability.backend === "otlp" ? t("collectorURL") : t("baseURL")}
                      <Input
                        type="url"
                        value={observability.baseURL}
                        onChange={(event) => setObservability({ ...observability, baseURL: event.target.value })}
                      />
                      {observability.backend === "otlp" && <span className="text-xs text-muted-foreground">{t("otlpHint")}</span>}
                    </label>
                  )}
                  {observability.backend === "langfuse" && (
                    <>
                      <label className="grid gap-1 text-sm">
                        {t("publicKey")}
                        <Input
                          value={observability.publicKey}
                          onChange={(event) => setObservability({ ...observability, publicKey: event.target.value })}
                        />
                      </label>
                      <label className="grid gap-1 text-sm">
                        {t("secretKey")}
                        <Input
                          type="password"
                          autoComplete="off"
                          value={observability.secretKey ?? ""}
                          placeholder={config.observability.backend === "langfuse" ? t("keepSecret") : t("enterSecret")}
                          onChange={(event) => setObservability({ ...observability, secretKey: event.target.value })}
                        />
                      </label>
                    </>
                  )}
                </fieldset>
              )}
              {section === "language" && (
                <fieldset disabled={saving} className="grid min-w-0 gap-3 rounded-md border p-3">
                  <legend className="px-1 text-sm font-semibold">{t("interfaceLanguage")}</legend>
                  <ConfigSelect
                    label={t("interfaceLanguage")}
                    value={locale}
                    disabled={saving}
                    options={locales.map((value) => ({ value, label: languageNames[value] }))}
                    onChange={(value) => setLocale(value as Locale)}
                  />
                </fieldset>
              )}
            </div>
            <div className="shrink-0 space-y-2 border-t px-3 py-3 sm:px-6">
              {error && <p role="alert" className="max-h-16 overflow-y-auto break-words text-sm text-destructive">{error}</p>}
              <DialogFooter className="flex-row justify-end gap-2">
                <DialogClose asChild>
                  <Button type="button" variant="outline" disabled={saving}>{t("cancel")}</Button>
                </DialogClose>
                <Button type="submit" disabled={saving}>{saving ? t("saving") : t("save")}</Button>
              </DialogFooter>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
