import { getLanguage } from "obsidian";

import en from "./locales/en.json" with { type: "json" };
import ru from "./locales/ru.json" with { type: "json" };

const locales: Record<string, Record<string, string>> = {
  en,
  ru,
};

function readLocale(): string {
  try {
    const language = typeof getLanguage === "function" ? getLanguage() : undefined;
    return typeof language === "string" ? language.split(/[-_]/)[0] : "en";
  } catch {
    return "en";
  }
}

const locale = readLocale();

export function t(key: keyof typeof en) {
  return locales[locale]?.[key] ?? en[key] ?? key;
}
