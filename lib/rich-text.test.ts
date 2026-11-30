import { describe, expect, it } from "vitest";
import { cleanRichText, isBlankRichText } from "./rich-text";

const ours = (src: string) => src.startsWith("https://ok/");
const clean = (html: string | null | undefined) => cleanRichText(html, ours);

describe("cleanRichText", () => {
  it("keeps what the editor's toolbar makes", () => {
    const html =
      "<p><strong>a</strong> <em>b</em> <u>c</u> <s>d</s><br />e</p><h2>t</h2><h3>s</h3><ul><li>x</li></ul><ol><li>y</li></ol>";
    expect(clean(html)).toBe(html);
  });

  it("drops style, class, id and event attributes", () => {
    expect(clean('<p style="color:red" class="x" id="y" onclick="z()">a</p>')).toBe("<p>a</p>");
  });

  it("drops scripts and styles with their content", () => {
    expect(clean("<script>alert(1)</script><p>a</p>")).toBe("<p>a</p>");
    expect(clean("<style>p{color:red}</style><p>a</p>")).toBe("<p>a</p>");
  });

  it("drops tags off the list but keeps their text", () => {
    const out = clean("<h1>a</h1><div>b</div><table><tr><td>c</td></tr></table><iframe src='https://x.com'></iframe>");
    expect(out).not.toMatch(/<(h1|div|table|tr|td|iframe)/);
    expect(out).toContain("a");
    expect(out).toContain("b");
    expect(out).toContain("c");
  });

  it("makes every link open outside, with no script on it", () => {
    expect(clean('<p><a href="https://x.com" onclick="y()">l</a></p>')).toBe(
      '<p><a href="https://x.com" target="_blank" rel="noopener noreferrer">l</a></p>',
    );
  });

  it.each(["javascript:alert(1)", "mailto:a@b.c", "tel:012345678", "data:text/html,x"])(
    "drops the address of a %s link",
    (href) => {
      expect(clean(`<p><a href="${href}">l</a></p>`)).toBe("<p>l</p>");
    },
  );

  it.each(["/admin", "#top", "https:evil.example", " ", "ftp://x.example/a"])(
    "unwraps a link to %o, keeping its text",
    (href) => {
      expect(clean(`<p>see <a href="${href}">this</a></p>`)).toBe("<p>see this</p>");
    },
  );

  it("unwraps a link with no address at all", () => {
    expect(clean("<p><a>this</a></p>")).toBe("<p>this</p>");
    expect(clean('<p><a href="mailto:info@gsc.example">info@gsc.example</a></p>')).toBe("<p>info@gsc.example</p>");
  });

  it("keeps our own photos with only src and alt", () => {
    const out = clean('<img src="https://ok/a.jpg" alt="x" onerror="y()" width="9" style="float:left">');
    expect(out).toContain('src="https://ok/a.jpg"');
    expect(out).toContain('alt="x"');
    expect(out).not.toMatch(/onerror|width|style/);
  });

  it.each(["https://evil/a.jpg", "data:image/png;base64,AAAA", "//evil/a.jpg", ""])(
    "removes a photo from %o",
    (src) => {
      expect(clean(`<p>a</p><img src="${src}">`)).toBe("<p>a</p>");
    },
  );

  it.each([null, undefined, "", "   ", "<p></p>", "<p><br></p>", "<p> </p><p>&nbsp;</p>", "<h2></h2><ul><li></li></ul>"])(
    "saves nothing for %o",
    (html) => {
      expect(clean(html)).toBeNull();
    },
  );

  it("saves nothing for zero-width spaces, which Khmer keyboards type for Space", () => {
    expect(clean("<p>\u200B</p>")).toBeNull();
    expect(clean("<p> \u200B </p><p>\u200B\u200B</p>")).toBeNull();
  });

  it("keeps a description that is only a photo", () => {
    expect(clean('<p><img src="https://ok/a.jpg"></p>')).toContain("<img");
  });

  it("is nothing when the only content was a photo it removed", () => {
    expect(clean('<p><img src="https://evil/a.jpg"></p>')).toBeNull();
  });
});

describe("isBlankRichText", () => {
  it("is true for an empty editor", () => {
    expect(isBlankRichText("<p></p>")).toBe(true);
    expect(isBlankRichText(null)).toBe(true);
  });

  it("is false for text or a photo", () => {
    expect(isBlankRichText("<p>a</p>")).toBe(false);
    expect(isBlankRichText('<p><img src="https://ok/a.jpg" /></p>')).toBe(false);
  });
});
