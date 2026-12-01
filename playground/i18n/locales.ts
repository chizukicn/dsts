export const locales = ["zh-CN", "en"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "zh-CN";

export const languageNames: Record<Locale, string> = {
  "zh-CN": "简体中文",
  "en": "English"
};
