import type messages from "../messages/en.json";
import type { Locale as PlaygroundLocale } from "./locales";

declare module "next-intl" {
  interface AppConfig {
    Locale: PlaygroundLocale;
    Messages: typeof messages;
  }
}
