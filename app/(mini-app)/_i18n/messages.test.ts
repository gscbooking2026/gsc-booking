import { describe, expect, it } from "vitest";
import { en } from "./messages/en";
import { km } from "./messages/km";
import { placeholdersOf } from "./translate";
import type { DeepPartial } from "./types";

type Node = Record<string, unknown>;
const isObj = (v: unknown): v is Node => typeof v === "object" && v !== null;
// A dictionary leaf is a string, a Plural ({ other }) or a Heading ({ accent }).
const isPlural = (v: unknown) => isObj(v) && typeof v.other === "string";
const isHeading = (v: unknown) => isObj(v) && typeof v.accent === "string";
const isLeaf = (v: unknown) => typeof v === "string" || isPlural(v) || isHeading(v);

function walk(node: Node, prefix = ""): [string, unknown][] {
  return Object.entries(node).flatMap(([k, v]) =>
    isLeaf(v) || !isObj(v) ? [[prefix + k, v] as [string, unknown]] : walk(v, `${prefix}${k}.`),
  );
}
const at = (root: Node, path: string): unknown =>
  path.split(".").reduce<unknown>((n, k) => (isObj(n) ? n[k] : undefined), root);
const texts = (v: unknown): string[] =>
  typeof v === "string" ? [v] : isObj(v) ? Object.values(v).filter((x): x is string => typeof x === "string") : [];
const placeholders = (v: unknown) => [...new Set(texts(v).flatMap(placeholdersOf))].sort();

function missingKmKeys() {
  return walk(en).map(([p]) => p).filter((p) => at(km, p) === undefined);
}
function placeholderMismatches() {
  return walk(en)
    .filter(([p]) => at(km, p) !== undefined)
    .filter(([p, v]) => placeholders(v).join() !== placeholders(at(km, p)).join())
    .map(([p]) => p);
}
function kmPluralsWithoutOther() {
  return walk(en)
    .filter(([, v]) => isPlural(v))
    .map(([p]) => p)
    .filter((p) => {
      const leaf = at(km, p);
      return isObj(leaf) && !isPlural(leaf);
    });
}

const shapeOf = (v: unknown) => (typeof v === "string" ? "string" : isHeading(v) ? "heading" : isPlural(v) ? "plural" : "other");
/** km leaves whose kind (string, Plural, Heading) differs from en's. */
function leafShapeMismatches(enDict: Node, kmDict: Node) {
  return walk(enDict)
    .filter(([p]) => at(kmDict, p) !== undefined)
    .filter(([p, v]) => shapeOf(v) !== shapeOf(at(kmDict, p)))
    .map(([p]) => p);
}

// Compile-time twin of the shape test: `tsc` fails if DeepPartial lets a km
// leaf take another kind than its en leaf.
type ShapeFixture = DeepPartial<{
  s: "Total";
  h: { before: "Top up"; accent: "credits"; after: "" };
  p: { one: "1 booking"; other: "{count} bookings" };
}>;
// @ts-expect-error a Heading where en has a string
const headingForString: ShapeFixture = { s: { before: "", accent: "x", after: "" } };
// @ts-expect-error a string where en has a Heading
const stringForHeading: ShapeFixture = { h: "x" };
// @ts-expect-error a string where en has a Plural
const stringForPlural: ShapeFixture = { p: "x" };
// @ts-expect-error a Plural where en has a Heading
const pluralForHeading: ShapeFixture = { h: { other: "x" } };
const sameShapes: ShapeFixture = { s: "x", h: { before: "", accent: "x", after: "" }, p: { other: "x" } };
void [headingForString, stringForHeading, stringForPlural, pluralForHeading, sameShapes];

describe("dictionaries", () => {
  it("km has every en key", () => expect(missingKmKeys()).toEqual([]));
  it("km uses the same placeholders as en", () => expect(placeholderMismatches()).toEqual([]));
  it("km plural leaves have `other`", () => expect(kmPluralsWithoutOther()).toEqual([]));
  it("km leaves have the same kind as en's", () => expect(leafShapeMismatches(en, km)).toEqual([]));
  it("the kind check catches a string, Heading or Plural in the wrong place", () =>
    expect(
      leafShapeMismatches(
        { a: "Total", b: { before: "Top up", accent: "credits", after: "" }, c: { one: "1", other: "{count}" }, d: "ok" },
        { a: { before: "", accent: "x", after: "" }, b: "x", c: "x", d: "ok" },
      ),
    ).toEqual(["a", "b", "c"]));
});
