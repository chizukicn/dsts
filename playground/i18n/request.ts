import { getRequestConfig } from "next-intl/server";
import { defaultLocale } from "@/i18n/locales";
import { readConfig } from "@/lib/config-store";

const messages = {
  "zh-CN": () => import("../messages/zh-CN.json"),
  "en": () => import("../messages/en.json")
};

export default getRequestConfig(async ({ locale: requestedLocale }) => {
  const locale = requestedLocale === "en" || requestedLocale === "zh-CN"
    ? requestedLocale
    : (await readConfig().catch(() => undefined))?.locale ?? defaultLocale;
  return { locale, messages: (await messages[locale]()).default };
});
