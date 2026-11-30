import sanitizeHtml from "sanitize-html";

// Rich text (2026-11-27): an announcement's description is HTML written in the
// admin editor and shown as is in the Mini App. Nothing reaches the database
// without `cleanRichText`, which is what makes showing it as is safe.

/** Most HTML one description may hold. */
export const RICH_TEXT_MAX_LENGTH = 50_000;

/** What the editor's toolbar can make — nothing else survives a save. */
const ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "u", "s", "h2", "h3", "ul", "ol", "li", "a", "img"];

/** True when there's no text and no photo: `<p></p>`, `<p><br></p>`, spaces. */
export function isBlankRichText(html: string | null | undefined): boolean {
  if (!html) return true;
  if (/<img\b/i.test(html)) return false;
  // U+200B too: Khmer keyboards type it for Space.
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|[\s\u200B]/g, "") === "";
}

/**
 * Cleans HTML down to the allow-list: no styles, classes, scripts or event
 * attributes; links http/https only and always opening outside; photos only
 * where `isAllowedImage(src)` says so (our own storage). Null when nothing
 * visible is left, so an emptied editor saves as "no description".
 */
export function cleanRichText(
  html: string | null | undefined,
  isAllowedImage: (src: string) => boolean,
): string | null {
  if (!html) return null;
  const cleaned = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { a: ["href", "target", "rel"], img: ["src", "alt"] },
    // Telegram drops mailto:/tel: inside the Mini App, so they'd do nothing.
    allowedSchemes: ["http", "https"],
    allowProtocolRelative: false,
    transformTags: {
      // A link that isn't a full http/https address (relative, mailto:, none
      // at all) would be dead blue text in the Mini App. Renaming it to a tag
      // off the list unwraps it: the tag goes, its text stays.
      a: (tagName, attribs) =>
        /^https?:\/\//i.test(attribs.href ?? "")
          ? { tagName, attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer" } }
          : { tagName: "span", attribs: {} },
    },
    exclusiveFilter: (frame) => frame.tag === "img" && !(frame.attribs.src && isAllowedImage(frame.attribs.src)),
  }).trim();
  return isBlankRichText(cleaned) ? null : cleaned;
}
