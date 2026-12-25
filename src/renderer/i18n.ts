import type { AbstractIntlMessages } from "use-intl";
import en from "./messages/en.json";

/** Interface languages offered by the SEENALYZE dashboard, in picker order. */
export const UI_LOCALES = ["hu", "en", "de", "cs", "hr", "es", "pt-BR", "es-CL", "ar-EG", "fil-PH"] as const;

export type UiLocale = (typeof UI_LOCALES)[number];

export const DEFAULT_UI_LOCALE: UiLocale = "en";

/** Native names shown in the picker; never translated. */
export const LOCALE_NAMES: Record<UiLocale, string> = {
  hu: "Magyar",
  en: "English",
  de: "Deutsch",
  cs: "Čeština",
  hr: "Hrvatski",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  "es-CL": "Español (Chile)",
  "ar-EG": "العربية (مصر)",
  "fil-PH": "Filipino",
};

type Catalog = () => Promise<{ default: AbstractIntlMessages }>;

// Only English is part of every window's first load; the chosen language is read when it is needed.
const CATALOG: Record<Exclude<UiLocale, "en">, Catalog> = {
  hu: () => import("./messages/hu.json"),
  de: () => import("./messages/de.json"),
  cs: () => import("./messages/cs.json"),
  hr: () => import("./messages/hr.json"),
  es: () => import("./messages/es.json"),
  "pt-BR": () => import("./messages/pt-BR.json"),
  "es-CL": () => import("./messages/es-CL.json"),
  "ar-EG": () => import("./messages/ar-EG.json"),
  "fil-PH": () => import("./messages/fil-PH.json"),
};

/** English, available at once: the fallback, and the language until another one has loaded. */
export const DEFAULT_MESSAGES: AbstractIntlMessages = en;

const RTL_LOCALES = new Set<UiLocale>(["ar-EG"]);

/** Maps any language tag (for example `pt`, `es_cl`, `tl`) to a supported locale, or null. */
export function matchLocale(value: string | null | undefined): UiLocale | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().replaceAll("_", "-").toLowerCase();
  const exact = UI_LOCALES.find((locale) => locale.toLowerCase() === normalized);
  if (exact) return exact;
  const base = normalized.split("-")[0];
  if (base === "tl") return "fil-PH";
  return UI_LOCALES.find((locale) => locale.split("-")[0].toLowerCase() === base) ?? null;
}

export function isUiLocale(value: unknown): value is UiLocale {
  return typeof value === "string" && (UI_LOCALES as readonly string[]).includes(value);
}

/** The tag numbers and dates are formatted with: Western digits in Arabic too, like the texts and measurements around them. */
export function formattingLocale(locale: UiLocale): string {
  return locale === "ar-EG" ? "ar-EG-u-nu-latn" : locale;
}

export function directionFor(locale: UiLocale): "ltr" | "rtl" {
  return RTL_LOCALES.has(locale) ? "rtl" : "ltr";
}

/** Catalog for a language tag, falling back to English when the tag is not supported or cannot be loaded. */
export async function loadMessages(language: string | null | undefined): Promise<{ locale: UiLocale; messages: AbstractIntlMessages }> {
  const locale = matchLocale(language) ?? DEFAULT_UI_LOCALE;
  if (locale !== "en") {
    try {
      return { locale, messages: (await CATALOG[locale]()).default };
    } catch (error) {
      console.error(`[language] the ${locale} texts could not be loaded; showing English`, error);
    }
  }
  return { locale: DEFAULT_UI_LOCALE, messages: DEFAULT_MESSAGES };
}
