// Translation and appearance helpers for the screen-recording windows. Their
// text lives with the rest of the app in messages/<locale>.json under
// `screenRecording`, and is formatted by the same library as the studio UI.
//
// Static markup:
//   <span data-i18n="editor.export.button"></span>                 -> textContent
//   <button data-i18n-attr="aria-label:editor.play;title:editor.play"> -> attributes

import { createTranslator } from 'use-intl/core';
import { directionFor, formattingLocale, loadMessages } from '../../i18n';

// The studio stores the chosen interface language on this device; these windows use the same one.
const LANGUAGE_KEY = 'seenalyze-studio-language';

function chosenLanguage() {
  try {
    return window.localStorage.getItem(LANGUAGE_KEY) ?? navigator.language;
  } catch (error) {
    console.warn('Interface language unavailable; using the system language', error);
    return navigator.language;
  }
}

let LOCALE = 'en';
let translate = null;
let numberFormat = null;

let request = 0;

/** Resolves to false when a newer language was chosen while this one was loading. */
async function useLanguage(language) {
  const current = ++request;
  const { locale, messages } = await loadMessages(language);
  if (current !== request) return false;
  LOCALE = locale;
  translate = createTranslator({
    locale: formattingLocale(locale),
    messages,
    namespace: 'screenRecording',
    onError: (error) => console.error(error)
  });
  numberFormat = new Intl.NumberFormat(formattingLocale(locale));
  return true;
}
// Modules that import this one start only once the texts are there.
await useLanguage(chosenLanguage());

/** @param {string} key @param {Record<string, string | number>} [values] */
export function t(key, values) {
  return translate(key, values);
}

export function intlLocale() {
  return formattingLocale(LOCALE);
}

/** @param {number} value */
export function formatNumber(value) {
  return numberFormat.format(value);
}

/**
 * Translates `[data-i18n]` and `[data-i18n-attr]` elements inside `root`.
 * @param {ParentNode} [root]
 */
function applyTranslations(root = document) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.getAttribute('data-i18n'));
  }
  for (const element of root.querySelectorAll('[data-i18n-attr]')) {
    for (const pair of element.getAttribute('data-i18n-attr').split(';')) {
      const [attribute, key] = pair.split(':').map((part) => part.trim());
      if (attribute && key) element.setAttribute(attribute, t(key));
    }
  }
}

export function initI18n() {
  document.documentElement.lang = LOCALE;
  document.documentElement.dir = directionFor(LOCALE);
  applyTranslations(document);
}

const localeListeners = new Set();

// A language picked in the studio while this window is open applies right away.
window.addEventListener('storage', (event) => {
  if (event.key !== LANGUAGE_KEY) return;
  void useLanguage(chosenLanguage()).then((applied) => {
    if (!applied) return;
    initI18n();
    for (const listener of localeListeners) listener(LOCALE);
  });
});

/**
 * Calls `callback` after the interface language changed and the page's static text was updated.
 * @param {(locale: string) => void} callback
 * @returns {() => void}
 */
export function onLocaleChange(callback) {
  localeListeners.add(callback);
  return () => localeListeners.delete(callback);
}
