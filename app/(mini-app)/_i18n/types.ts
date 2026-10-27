import type { en } from "./messages/en";

export type Lang = "en" | "km";
export const LANGS: readonly Lang[] = ["en", "km"];

/** A dictionary leaf with a count. English has both forms, Khmer only `other`. */
export type Plural = { one?: string; other: string };

/** A dictionary leaf for a page title with one accented word. Render order is
 *  before, accent, after. English joins non-empty parts with a space; Khmer
 *  writes no spaces between words, so its strings carry any spacing inside. */
export type Heading = { before: string; accent: string; after: string };

export type Vars = Record<string, string | number>;

export type Messages = typeof en;

/** Optional keys, each leaf the same kind as en's: string, Plural or Heading. */
export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends string
    ? string
    : T[K] extends Heading
      ? Heading
      : T[K] extends Plural
        ? Plural
        : DeepPartial<T[K]>;
};
export type KmMessages = DeepPartial<Messages>;

type PathsTo<T, Leaf, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends Leaf
    ? `${P}${K}`
    : T[K] extends string
      ? never
      : T[K] extends object
        ? PathsTo<T[K], Leaf, `${P}${K}.`>
        : never;
}[keyof T & string];

/** Dot paths whose leaf is a string or a Plural. */
export type TextKey = PathsTo<Messages, string | Plural>;
/** Dot paths whose leaf is a Heading. */
export type HeadingKey = PathsTo<Messages, Heading>;
