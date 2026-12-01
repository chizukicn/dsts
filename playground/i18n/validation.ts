import type { useTranslations } from "next-intl";
import type { ZodIssue } from "zod";
import type messages from "../messages/en.json";

export function validationMessage(t: ReturnType<typeof useTranslations<"Errors">>, issue?: ZodIssue): string {
  const key = issue?.message as keyof typeof messages.Errors | undefined;
  return key && t.has(key) ? t(key) : t("invalidConfig");
}
