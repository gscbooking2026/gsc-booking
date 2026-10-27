// Prints the side-by-side English / Khmer review list as Markdown, one table
// row per dictionary leaf, grouped by namespace.
//
//   node --experimental-strip-types --no-warnings 'app/(mini-app)/_i18n/export-review.mjs' \
//     > docs/superpowers/plans/2026-10-23-mini-app-khmer-review.md
//
// Careful: the committed review file has a hand-written "Findings not applied"
// section appended after the generated tables. Re-running the command above
// with `>` overwrites it, so write to another file and merge, or append that
// section back afterwards.
//
// Plain JS on purpose, so it isn't type-checked: it imports each namespace's
// `.ts` file directly, which works because those files have no runtime imports.

// Same order as messages/en/index.ts.
const NAMESPACES = [
  "common",
  "nav",
  "home",
  "book",
  "payment",
  "topup",
  "bookings",
  "cancel",
  "status",
  "profile",
  "errors",
];

const load = async (lang, ns) =>
  (await import(new URL(`./messages/${lang}/${ns}.ts`, import.meta.url)))[ns];

const isObj = (v) => typeof v === "object" && v !== null;
// A leaf is a string, a Plural ({ one?, other }) or a Heading ({ before, accent, after }).
const isPlural = (v) => isObj(v) && typeof v.other === "string";
const isHeading = (v) => isObj(v) && typeof v.accent === "string";
const isLeaf = (v) => typeof v === "string" || isPlural(v) || isHeading(v);

function leaves(node, prefix) {
  return Object.entries(node).flatMap(([k, v]) =>
    isLeaf(v) || !isObj(v) ? [[`${prefix}.${k}`, v]] : leaves(v, `${prefix}.${k}`),
  );
}

const at = (root, path) => path.split(".").reduce((n, k) => (isObj(n) ? n[k] : undefined), root);

function show(v) {
  if (v === undefined) return "(missing)";
  if (typeof v === "string") return v;
  if (isHeading(v)) return [v.before, `[${v.accent}]`, v.after].filter(Boolean).join(" · ");
  if (isPlural(v)) return [v.one, v.other].filter((s) => s !== undefined).join(" / ");
  return String(v);
}

// Markdown trims cell edges, so a meaningful edge space (" & ") is shown as ␠.
const cell = (s) =>
  s
    .replace(/\|/g, "\\|")
    .replace(/\n/g, "<br>")
    .replace(/^ +| +$/g, (m) => "␠".repeat(m.length));

const groups = await Promise.all(
  NAMESPACES.map(async (ns) => {
    const [en, km] = await Promise.all([load("en", ns), load("km", ns)]);
    return { ns, rows: leaves(en, ns).map(([key, v]) => [key, v, at({ [ns]: km }, key)]) };
  }),
);
const rowCount = groups.reduce((n, g) => n + g.rows.length, 0);

const out = [
  "# Mini App Khmer review",
  "",
  `Every piece of Mini App text in English and Khmer, side by side, for your final sign-off: ${rowCount} rows in ${groups.length} groups. The three-pass Khmer expert review (AI reviewers) has already been applied. The findings that were not applied are listed at the end, each with its reason.`,
  "",
  "How to read it:",
  "",
  "- **Key** is where the text lives in code: `book.summary.total` is in `messages/km/book.ts`, under `summary.total`. Search for a key to find the screen that uses it.",
  "- `{amount}`, `{time}`, `{no}` and the like are filled in by the app, for example $12.00, 6:00 PM or GSC-0228.",
  "- Plural rows show `one / other` in English. Khmer has a single form.",
  "- Headings show `before · [accent] · after`. The part in [brackets] is the gradient-coloured word, and Khmer joins the parts without spaces.",
  "- ␠ marks a space at the start or end of a text.",
  "- Credit is **ក្រេឌីត** everywhere, never ឥណទាន. Grand Sports, ABA, KHQR, Telegram and branch and court names stay in English. Digits stay 1, 2, 3.",
  "",
  "The agreed Khmer terms are in `app/(mini-app)/_i18n/glossary.md`.",
];
for (const { ns, rows } of groups) {
  out.push("", `## ${ns}`, "", "| Key | English | Khmer |", "| --- | --- | --- |");
  for (const [key, en, km] of rows) out.push(`| \`${key}\` | ${cell(show(en))} | ${cell(show(km))} |`);
}
process.stdout.write(`${out.join("\n")}\n`);
