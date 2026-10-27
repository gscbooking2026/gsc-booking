import { en } from "./messages/en";
import { km } from "./messages/km";
import type { HeadingKey, Heading, Lang, TextKey, Vars } from "./types";

type Dict = Record<string, unknown>;

const PLACEHOLDER = /\{(\w+)\}/g;

function isObj(v: unknown): v is Dict {
  return typeof v === "object" && v !== null;
}

function leafAt(dict: Dict, key: string): unknown {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (!isObj(node)) return undefined;
    node = node[part];
  }
  return node;
}

function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

function pick(leaf: unknown, lang: Lang, vars?: Vars): string | undefined {
  if (typeof leaf === "string") return leaf;
  if (isObj(leaf) && typeof leaf.other === "string") {
    // Only English has a singular; Khmer uses `other` for every count.
    if (lang === "en" && vars?.count === 1 && typeof leaf.one === "string") return leaf.one;
    return leaf.other;
  }
  return undefined;
}

function isHeading(v: unknown): v is Heading {
  return isObj(v) && typeof v.accent === "string";
}

/** Keys are plain strings here so tests can use fixture dictionaries.
 *  Test seam: the real `translate` and `headingOf` are this bound to `en`/`km`. */
export function createTranslator(dicts: { en: Dict; km: Dict }) {
  return {
    translate(lang: Lang, key: string, vars?: Vars): string {
      const text = pick(leafAt(dicts[lang], key), lang, vars) ?? pick(leafAt(dicts.en, key), "en", vars);
      return text === undefined ? key : interpolate(text, vars);
    },
    headingOf(lang: Lang, key: string): Heading {
      const found = leafAt(dicts[lang], key);
      if (isHeading(found)) return found;
      const fallback = leafAt(dicts.en, key);
      return isHeading(fallback) ? fallback : { before: "", accent: key, after: "" };
    },
  };
}

const bound = createTranslator({ en, km });
export const translate: (lang: Lang, key: TextKey, vars?: Vars) => string = bound.translate;
export const headingOf: (lang: Lang, key: HeadingKey) => Heading = bound.headingOf;

/** Splits "+{amount} in credits" around slots: [slot.amount, " in credits"].
 *  Placeholders without a slot stay literal. React callers pass ReactNodes. */
export function richParts(template: string, slots: Record<string, unknown>): unknown[] {
  const parts: unknown[] = [];
  let text = "";
  let last = 0;
  for (const m of template.matchAll(PLACEHOLDER)) {
    const name = m[1];
    if (!(name in slots)) continue;
    text += template.slice(last, m.index);
    if (text) parts.push(text);
    text = "";
    parts.push(slots[name]);
    last = m.index + m[0].length;
  }
  text += template.slice(last);
  if (text) parts.push(text);
  return parts;
}

/** Sorted unique `{name}` names in a string. */
export function placeholdersOf(s: string): string[] {
  return [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort();
}
