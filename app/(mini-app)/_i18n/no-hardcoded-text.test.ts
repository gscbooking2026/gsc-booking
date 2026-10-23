import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The leftover-English guard. Parses every Mini App `.tsx` (outside `_i18n/`
 * and tests) with the TypeScript compiler, so comments never count, and
 * reports customer-facing text that doesn't come from the dictionaries:
 *   (a) JSX text with a Latin word
 *   (b) literals in `aria-label`, `placeholder`, `title`, `alt`, `label`
 *   (c) literals passed straight to `toast()` and its variants
 *   (d) sentence-like literals in JSX `{…}`, and in plain string props on components
 *   (e) sentence-like SCREAMING_CASE constants
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const MINI_APP = "app/(mini-app)";

/** Text that stays English in both languages: names, and the pill's codes.
 *  Each is taken out of a text, as a whole word, before the rules look at it.
 *  Symbols (—, ·, $) need no entry: no rule fires without Latin letters. */
export const ALLOWED: readonly string[] = [
  "Grand Sports",
  "GSC",
  "ABA KHQR",
  "ABA",
  "KHQR",
  "Telegram",
  "EN",
  "KH",
];

/** Files not converted yet, so not scanned. Each screen task removes its own
 *  files first; the lines flagged then are its failing test. */
export const PENDING_FILES: readonly string[] = [];

type Hit = { line: number; text: string };

const TEXT_ATTRIBUTES = new Set(["aria-label", "placeholder", "title", "alt", "label"]);
const TOAST_CALLS = new Set(["toast", "toast.error", "toast.success", "toast.message"]);
const SCREAMING_CASE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]{2,}[0-9]*$/;

const ALLOWED_WORDS = new RegExp(
  `(?<![A-Za-z])(?:${[...ALLOWED]
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})(?![A-Za-z])`,
  "g",
);

/** Two Latin letters in a row, once names and entities (&nbsp;) are out. */
function hasWord(text: string): boolean {
  return /[A-Za-z]{2,}/.test(text.replace(ALLOWED_WORDS, " ").replace(/&#?\w+;/g, " "));
}

/** A Tailwind class list: every token lowercase (arbitrary values like
 *  `text-[#16151F]` aside) and at least one `-` or `:` utility. */
function isClassList(text: string): boolean {
  const tokens = text.replace(/\[[^\]]*\]/g, "").trim().split(/\s+/);
  return tokens.every((t) => /^[a-z0-9!:/._%()-]+$/.test(t)) && tokens.some((t) => /[-:]/.test(t));
}

/** A space and a letter, and not a class list. */
function isSentence(text: string): boolean {
  const rest = text.replace(ALLOWED_WORDS, " ");
  return /\S\s+\S/.test(rest) && /[A-Za-z]/.test(rest) && !isClassList(text);
}

function isLiteral(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.TemplateExpression {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);
}

/** The literals an expression can evaluate to directly: through conditionals,
 *  `+`, `||`, `??`, `&&` and parentheses, never into calls such as `t("…")`. */
function literalsIn(node: ts.Expression): ts.Expression[] {
  if (isLiteral(node)) return [node];
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return literalsIn(node.expression);
  }
  if (ts.isConditionalExpression(node)) return [...literalsIn(node.whenTrue), ...literalsIn(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (
      op === ts.SyntaxKind.PlusToken ||
      op === ts.SyntaxKind.BarBarToken ||
      op === ts.SyntaxKind.QuestionQuestionToken ||
      op === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      return [...literalsIn(node.left), ...literalsIn(node.right)];
    }
  }
  return [];
}

/** Every literal in a constant's value, templates whole. Functions and JSX
 *  inside it are left to the other rules. */
function allLiterals(node: ts.Node): ts.Expression[] {
  if (isLiteral(node)) return [node];
  if (ts.isFunctionLike(node) || ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
    return [];
  }
  return node.getChildren().flatMap(allLiterals);
}

/** A literal's text, with `${…}` standing in for a template's expressions. */
function literalText(node: ts.Expression): string {
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((s) => "${…}" + s.literal.text).join("");
  }
  return (node as ts.StringLiteral | ts.NoSubstitutionTemplateLiteral).text;
}

function scanSource(source: string, fileName: string): Hit[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: Hit[] = [];
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const check = (nodes: ts.Expression[], rule: (text: string) => boolean) => {
    for (const node of nodes) {
      const text = literalText(node);
      if (rule(text)) hits.push({ line: lineOf(node.getStart(sf)), text });
    }
  };

  function visit(node: ts.Node) {
    // (a) JSX text
    if (ts.isJsxText(node) && hasWord(node.text)) {
      const lead = node.text.length - node.text.trimStart().length;
      hits.push({ line: lineOf(node.pos + lead), text: node.text.replace(/\s+/g, " ").trim() });
    }

    if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sf);
      const init = node.initializer;
      const value = ts.isStringLiteral(init) ? init : ts.isJsxExpression(init) ? init.expression : undefined;
      const onComponent = /^[A-Z]/.test(node.parent.parent.tagName.getText(sf));
      if (value && TEXT_ATTRIBUTES.has(name)) {
        // (b) any word counts
        check(literalsIn(value), hasWord);
      } else if (value && !/class/i.test(name) && (ts.isJsxExpression(init) || onComponent)) {
        // (d) sentences in `attr={…}`, and in `prop="…"` on a component
        check(literalsIn(value), isSentence);
      }
    }

    // (d) sentences in a child `{…}` (an attribute's own `{…}` is handled above)
    if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      check(literalsIn(node.expression), isSentence);
    }

    // (c) toast("…"), toast.error("…"), …
    if (ts.isCallExpression(node) && TOAST_CALLS.has(node.expression.getText(sf)) && node.arguments[0]) {
      check(literalsIn(node.arguments[0]), hasWord);
    }

    // (e) const SOME_MESSAGE = "A sentence."
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      SCREAMING_CASE.test(node.name.text) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.parent) &&
      node.parent.flags & ts.NodeFlags.Const
    ) {
      check(allLiterals(node.initializer), isSentence);
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return hits.sort((x, y) => x.line - y.line);
}

/** Scans one file; `file` is repo-relative (e.g. "app/(mini-app)/home-client.tsx") or absolute. */
export function scanFile(file: string): Hit[] {
  return scanSource(readFileSync(path.resolve(REPO_ROOT, file), "utf8"), file);
}

function miniAppFiles(): string[] {
  return (readdirSync(path.join(REPO_ROOT, MINI_APP), { recursive: true }) as string[])
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && !f.startsWith("_i18n/"))
    .map((f) => `${MINI_APP}/${f}`)
    .sort();
}

describe("leftover-English guard", () => {
  it("finds no hard-coded English outside PENDING_FILES", () => {
    const hits = miniAppFiles()
      .filter((f) => !PENDING_FILES.includes(f))
      .flatMap((f) => scanFile(f).map((h) => `${f}:${h.line} ${h.text}`));
    expect(hits).toEqual([]);
  });

  it("has no pending files left: every Mini App file is converted", () => {
    expect(PENDING_FILES).toEqual([]);
  });

  it("lists only real Mini App files as pending", () => {
    const files = miniAppFiles();
    expect(PENDING_FILES.filter((f) => !files.includes(f))).toEqual([]);
  });
});

describe("guard rules", () => {
  const scan = (source: string) => scanSource(source, "fixture.tsx").map((h) => h.text);

  it("(a) flags JSX text with a Latin word, not names, symbols or entities", () => {
    expect(scan(`const View = () => <p>{branch} · Open until {time}</p>;`)).toEqual(["· Open until"]);
    expect(scan(`const View = () => <p>KHQR · {x} — $&nbsp;</p>;`)).toEqual([]);
    expect(scan(`const View = () => <p>Pay with ABA KHQR</p>;`)).toEqual(["Pay with ABA KHQR"]);
  });

  it("(b) flags literals in text attributes", () => {
    expect(scan(`const View = () => <button aria-label="Back" />;`)).toEqual(["Back"]);
    expect(scan(`const View = () => <img alt={open ? "Close" : "Open"} />;`)).toEqual(["Close", "Open"]);
    expect(scan("const View = () => <a title={`Book at ${name}`} />;")).toEqual(["Book at ${…}"]);
    expect(scan(`const View = () => <button aria-label={t("nav.back")} alt="" />;`)).toEqual([]);
  });

  it("(c) flags literals passed to toast", () => {
    expect(scan(`toast.error("Failed to load bookings.");`)).toEqual(["Failed to load bookings."]);
    expect(scan(`toast("Top-up cancelled.");`)).toEqual(["Top-up cancelled."]);
    expect(scan(`toast.error(translateNow("errors.x")); toast.success(MESSAGE);`)).toEqual([]);
  });

  it("(d) flags sentences in JSX expressions and component string props", () => {
    expect(scan(`const View = () => <p>{ok ? "Only confirmed bookings." : null}</p>;`)).toEqual([
      "Only confirmed bookings.",
    ]);
    expect(scan(`const View = () => <Row value={id ?? "Not linked"} />;`)).toEqual(["Not linked"]);
    expect(scan(`const View = () => <ScreenHeader step="BOOK A COURT" />;`)).toEqual(["BOOK A COURT"]);
  });

  it("(d) leaves class lists, single words and SVG data alone", () => {
    expect(
      scan(`const View = () => <p className={on ? "bg-white px-3" : "flex gap-2"}>{n === 1 ? "court" : "courts"}</p>;`),
    ).toEqual([]);
    expect(scan(`const View = () => <svg preserveAspectRatio="xMidYMid slice"><path d="M0 0L20 14" /></svg>;`)).toEqual(
      [],
    );
  });

  it("(e) flags sentence-like SCREAMING_CASE constants, not class lists", () => {
    expect(scan(`const OPEN_FAILED = "Couldn't open ABA. Please try again.";`)).toEqual([
      "Couldn't open ABA. Please try again.",
    ]);
    expect(scan(`const CHIP = "rounded-full px-3 text-[11px]"; const sectionLabel = "Not screaming";`)).toEqual([]);
  });

  it("never flags comments", () => {
    expect(scan(`// Open until close\nconst View = () => <p>{/* Book a court */}{t("home.title")}</p>;`)).toEqual([]);
  });
});
