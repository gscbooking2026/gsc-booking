// Used by the admin editor when staff paste — kept apart from rich-text.ts so
// the browser bundle doesn't pull in the server's HTML cleaner.

/** The value of one attribute inside a tag's source, or undefined. */
function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match?.[1] ?? match?.[2];
}

/** Only emoji: 🔥, 👨‍👩‍👧, 🇰🇭, 1️⃣ — and not a bare digit, which the emoji
 *  character class also lets through. */
const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u;
const HAS_EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3]/u;
const isEmoji = (text: string) => EMOJI_ONLY.test(text) && HAS_EMOJI.test(text);

/**
 * Takes out every `<img>` that `isAllowedImage(src)` turns down. Saving does
 * this again, properly (cleanRichText); doing it at paste time means the
 * editor never shows a photo that would vanish on Save.
 *
 * One kind is swapped rather than dropped: Facebook, Telegram Web and WhatsApp
 * Web draw each emoji as a small picture whose `alt` is the emoji, so text
 * copied from them would otherwise arrive with its emoji missing.
 */
export function stripForeignImages(html: string, isAllowedImage: (src: string) => boolean): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attribute(tag, "src");
    if (src && isAllowedImage(src)) return tag;
    const alt = attribute(tag, "alt");
    return alt && isEmoji(alt) ? alt : "";
  });
}
