"use client";

import type { ToolPart } from "@/components/ai-elements/tool";
import type { PlaygroundUIMessage } from "@/lib/chat-message";
import type { AdapterKind, PlaygroundConfig } from "@/lib/config";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { CheckIcon, CopyIcon, ExternalLinkIcon, PaperclipIcon, RotateCcwIcon, WrenchIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse
} from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSelectValue,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputAttachments
} from "@/components/ai-elements/prompt-input";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger
} from "@/components/ai-elements/reasoning";
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput
} from "@/components/ai-elements/tool";
import { Settings } from "@/components/Settings";
import { Button } from "@/components/ui/button";
import { SelectGroup, SelectLabel } from "@/components/ui/select";
import { TooltipProvider } from "@/components/ui/tooltip";
import { adapters, getActiveModel, playgroundConfigSchema } from "@/lib/config";
import { messagePartsInDisplayOrder, messageText } from "@/lib/messages";

const selectTriggerClassName = "h-7 w-fit max-w-[12rem] gap-1 border-0 px-1.5 shadow-none outline-none ring-0 focus:ring-0 focus-visible:ring-0 [&>span]:min-w-0 [&>span]:truncate";
const imageAccept = "image/jpeg,image/png,image/gif,image/webp";
const maxImageFiles = 4;
const maxImageBytes = 4 * 1024 * 1024;

function modelSelectionKey(providerId: string, modelId: string) {
  return `${providerId}\u001F${modelId}`;
}

function PromptAttachments({ removeLabel }: { removeLabel: string }) {
  const attachments = usePromptInputAttachments();
  if (!attachments.files.length) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-2 px-3 pt-3">
      {attachments.files.map((file) => (
        <div key={file.id} className="relative size-16 overflow-hidden rounded-md border bg-muted">
          <img alt={file.filename ?? ""} className="size-full object-cover" src={file.url} />
          <button
            type="button"
            className="absolute right-0.5 top-0.5 rounded-full bg-background/90 p-0.5 text-muted-foreground hover:text-foreground"
            aria-label={removeLabel}
            onClick={() => attachments.remove(file.id)}
          >
            <XIcon className="size-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

function AttachImageButton({ disabled, label }: { disabled: boolean; label: string }) {
  const attachments = usePromptInputAttachments();
  return (
    <PromptInputButton
      disabled={disabled}
      tooltip={label}
      aria-label={label}
      onClick={() => attachments.openFileDialog()}
    >
      <PaperclipIcon className="size-4" />
    </PromptInputButton>
  );
}

function PromptSubmit({
  busy,
  hasText,
  status,
  disabled,
  onStop
}: {
  busy: boolean;
  hasText: boolean;
  status: Parameters<typeof PromptInputSubmit>[0]["status"];
  disabled: boolean;
  onStop: () => void;
}) {
  const attachments = usePromptInputAttachments();
  return (
    <PromptInputSubmit
      status={status}
      disabled={!busy && ((!hasText && attachments.files.length === 0) || disabled)}
      onStop={onStop}
    />
  );
}

function parseModelSelection(value: string) {
  const split = value.indexOf("\u001F");
  if (split <= 0 || split === value.length - 1) {
    return undefined;
  }
  return { providerId: value.slice(0, split), modelId: value.slice(split + 1) };
}

function isToolPart(part: PlaygroundUIMessage["parts"][number]): part is ToolPart {
  return part.type === "dynamic-tool" || part.type.startsWith("tool-");
}

function toolName(part: PlaygroundUIMessage["parts"][number]): string {
  if (part.type === "dynamic-tool") {
    return part.toolName;
  }
  if (part.type.startsWith("tool-")) {
    return part.type.slice("tool-".length);
  }
  return "tool";
}

export function Chat({ initialConfig }: { initialConfig: PlaygroundConfig }) {
  const t = useTranslations("Chat");
  const errors = useTranslations("Errors");
  const controls = useTranslations("Controls");
  const [input, setInput] = useState("");
  const [config, setConfig] = useState(initialConfig);
  const [configError, setConfigError] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const [copiedId, setCopiedId] = useState("");
  const copiedTimeout = useRef(0);
  const active = getActiveModel(config.models);

  useEffect(() => () => window.clearTimeout(copiedTimeout.current), []);
  const modelGroups = useMemo(
    () => config.models.providers
      .map((provider) => ({
        id: provider.id,
        name: provider.name,
        models: provider.models.map((model) => ({
          value: modelSelectionKey(provider.id, model.id),
          label: model.model
        }))
      }))
      .filter((provider) => provider.models.length > 0),
    [config.models.providers],
  );
  const observability = config.observability;
  const mlflow = observability.backend === "mlflow" && observability.enabled ? observability : undefined;
  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/chat" }),
    []
  );
  const { messages, sendMessage, status, stop, setMessages, error, clearError } = useChat<PlaygroundUIMessage>({
    transport
  });

  const busy = status === "submitted" || status === "streaming";
  let errorText = configError || error?.message;
  if (!configError && errorText?.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(errorText);
      if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string") {
        errorText = parsed.error;
      }
    } catch {
      errorText = errors("requestFailed");
    }
  }

  async function persistConfig(draft: PlaygroundConfig) {
    if (savingConfig) {
      return;
    }
    const previous = config;
    setConfig(draft);
    setConfigError("");
    setSavingConfig(true);
    try {
      const response = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft)
      });
      const payload = await response.json();
      if (!response.ok) {
        setConfig(previous);
        setConfigError(typeof payload.error === "string" ? payload.error : errors("saveRetry"));
        return;
      }
      setConfig(playgroundConfigSchema.parse(payload));
    } catch {
      setConfig(previous);
      setConfigError(errors("saveRetry"));
    } finally {
      setSavingConfig(false);
    }
  }

  function switchModel(value: string) {
    const selection = parseModelSelection(value);
    if (!selection) {
      return;
    }
    void persistConfig({
      ...config,
      models: { ...config.models, active: selection }
    });
  }

  function switchAdapter(value: string) {
    if (!(adapters as readonly string[]).includes(value)) {
      return;
    }
    void persistConfig({
      ...config,
      adapter: value as AdapterKind
    });
  }

  return (
    <TooltipProvider>
      <div className="mx-auto flex h-dvh max-w-3xl flex-col px-4">
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 py-3">
          <Settings
            config={config}
            disabled={busy || savingConfig}
            onSave={(next) => {
              setConfigError("");
              setConfig(next);
            }}
          />
          {mlflow
            ? (
                <Button asChild size="sm" variant="outline">
                  <a href={`${mlflow.trackingUri.replace(/\/+$/, "")}/#/experiments/${mlflow.experimentId}/traces`} rel="noreferrer" target="_blank">
                    <ExternalLinkIcon className="size-4" />
                    MLflow
                  </a>
                </Button>
              )
            : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              stop();
              clearError();
              setConfigError("");
              setMessages([]);
              setInput("");
            }}
          >
            <RotateCcwIcon className="size-4" />
            {t("clear")}
          </Button>
        </div>

        <Conversation className="min-h-0 flex-1">
          <ConversationContent>
            {messages.length === 0
              ? (
                  <ConversationEmptyState
                    icon={<WrenchIcon className="size-8" />}
                  />
                )
              : (
                  messages.map((message, index) => {
                    const isLast = index === messages.length - 1;
                    const text = messageText(message);
                    const copied = copiedId === message.id;
                    const usage = message.role === "assistant" ? message.metadata?.totalUsage : undefined;
                    return (
                      <Message from={message.role} key={message.id}>
                        <MessageContent>
                          {messagePartsInDisplayOrder(message).map(({ part, partIndex }) => {
                            if (part.type === "reasoning") {
                              return (
                                <Reasoning
                                  key={`${message.id}-reasoning-${partIndex}`}
                                  isStreaming={busy && isLast && part.state === "streaming"}
                                  defaultOpen={part.state === "streaming"}
                                >
                                  <ReasoningTrigger />
                                  <ReasoningContent>{part.text}</ReasoningContent>
                                </Reasoning>
                              );
                            }

                            if (isToolPart(part)) {
                              const name = toolName(part);
                              return (
                                <Tool
                                  key={`${message.id}-tool-${"toolCallId" in part ? part.toolCallId : partIndex}`}
                                  defaultOpen={false}
                                >
                                  <ToolHeader
                                    type="dynamic-tool"
                                    toolName={name}
                                    state={part.state}
                                    title={name === "getCurrentTime" ? t("time") : name === "getWeather" ? t("weather") : name}
                                  />
                                  <ToolContent>
                                    {"input" in part && part.input !== undefined
                                      ? (
                                          <ToolInput input={part.input} />
                                        )
                                      : null}
                                    {"output" in part || "errorText" in part
                                      ? (
                                          <ToolOutput
                                            output={"output" in part ? part.output : undefined}
                                            errorText={"errorText" in part ? part.errorText : undefined}
                                          />
                                        )
                                      : null}
                                  </ToolContent>
                                </Tool>
                              );
                            }

                            if (part.type === "file" && part.mediaType?.startsWith("image/") && part.url) {
                              return (
                                <img
                                  key={`${message.id}-file-${partIndex}`}
                                  src={part.url}
                                  alt={part.filename ?? ""}
                                  className="max-h-56 max-w-full rounded-md border object-contain"
                                />
                              );
                            }

                            if (part.type === "text") {
                              return (
                                <MessageResponse key={`${message.id}-text-${partIndex}`}>
                                  {part.text}
                                </MessageResponse>
                              );
                            }

                            return null;
                          })}
                        </MessageContent>
                        {text || usage
                          ? (
                              <MessageActions className={message.role === "user" ? "justify-end" : undefined}>
                                {usage
                                  ? (
                                      <span className="px-1 text-xs text-muted-foreground tabular-nums">
                                        {t("tokenUsage", {
                                          input: usage.inputTokens,
                                          output: usage.outputTokens
                                        })}
                                      </span>
                                    )
                                  : null}
                                {text
                                  ? (
                                      <MessageAction
                                        tooltip={copied ? t("copied") : t("copy")}
                                        onClick={async () => {
                                          if (!navigator.clipboard?.writeText) {
                                            return;
                                          }
                                          await navigator.clipboard.writeText(text);
                                          setCopiedId(message.id);
                                          window.clearTimeout(copiedTimeout.current);
                                          copiedTimeout.current = window.setTimeout(() => {
                                            setCopiedId((current) => current === message.id ? "" : current);
                                          }, 1500);
                                        }}
                                      >
                                        {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
                                      </MessageAction>
                                    )
                                  : null}
                              </MessageActions>
                            )
                          : null}
                      </Message>
                    );
                  })
                )}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>

        {errorText
          ? (
              <div className="shrink-0 bg-destructive/10 px-4 py-2 text-sm text-destructive">
                {errorText}
              </div>
            )
          : null}

        <div className="shrink-0 space-y-1 pb-4 pt-2">
          <div className="flex justify-end gap-1">
            <PromptInputSelect
              value={active ? modelSelectionKey(active.provider.id, active.model.id) : undefined}
              disabled={busy || savingConfig || modelGroups.length === 0}
              onValueChange={switchModel}
            >
              <PromptInputSelectTrigger
                size="sm"
                className={selectTriggerClassName}
                aria-label={t("selectModel")}
              >
                <PromptInputSelectValue placeholder={t("noModel")} />
              </PromptInputSelectTrigger>
              <PromptInputSelectContent align="end">
                {modelGroups.map((provider) => (
                  <SelectGroup key={provider.id}>
                    <SelectLabel>{provider.name}</SelectLabel>
                    {provider.models.map((model) => (
                      <PromptInputSelectItem key={model.value} value={model.value}>
                        {model.label}
                      </PromptInputSelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </PromptInputSelectContent>
            </PromptInputSelect>
            <PromptInputSelect
              value={config.adapter}
              disabled={busy || savingConfig}
              onValueChange={switchAdapter}
            >
              <PromptInputSelectTrigger
                size="sm"
                className={selectTriggerClassName}
                aria-label={t("selectAdapter")}
              >
                <PromptInputSelectValue />
              </PromptInputSelectTrigger>
              <PromptInputSelectContent align="end">
                <PromptInputSelectItem value="chat">{t("adapterChat")}</PromptInputSelectItem>
                <PromptInputSelectItem value="json">{t("adapterJson")}</PromptInputSelectItem>
              </PromptInputSelectContent>
            </PromptInputSelect>
          </div>
          <PromptInput
            accept={imageAccept}
            multiple
            maxFiles={maxImageFiles}
            maxFileSize={maxImageBytes}
            onError={(error) => {
              setConfigError(
                error.code === "accept"
                  ? controls("invalidType")
                  : error.code === "max_file_size"
                    ? controls("fileTooLarge")
                    : error.code === "max_files"
                      ? controls("tooManyFiles")
                      : error.message
              );
            }}
            onSubmit={async (message) => {
              const text = message.text.trim();
              const files = message.files.filter((file) => file.mediaType?.startsWith("image/") && file.url);
              if ((!text && !files.length) || busy || !active) {
                return;
              }
              if (files.length && !active.model.supports.includes("vision")) {
                setConfigError(errors("visionRequired"));
                throw new Error(errors("visionRequired"));
              }
              setInput("");
              setConfigError("");
              clearError();
              await sendMessage({ text, files });
            }}
          >
            <PromptInputBody>
              <PromptAttachments removeLabel={t("removeImage")} />
              <PromptInputTextarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                disabled={busy}
              />
            </PromptInputBody>
            <PromptInputFooter>
              <PromptInputTools>
                <AttachImageButton
                  disabled={busy || !active?.model.supports.includes("vision")}
                  label={t("attachImage")}
                />
              </PromptInputTools>
              <PromptSubmit
                busy={busy}
                hasText={Boolean(input.trim())}
                status={status}
                disabled={!active}
                onStop={stop}
              />
            </PromptInputFooter>
          </PromptInput>
        </div>
      </div>
    </TooltipProvider>
  );
}
