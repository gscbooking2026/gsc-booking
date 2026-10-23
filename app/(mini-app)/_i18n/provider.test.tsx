import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HeadingText } from "./heading-text";
import { LanguageProvider, useI18n } from "./provider";
import { languageStore } from "./store";

/** React separates adjacent text nodes with comment markers; they are not content. */
const html = (node: React.ReactElement) => renderToString(node).replaceAll("<!-- -->", "");

const heading = { before: "Book", accent: "a Court", after: "Now" };

function Probe() {
  const { lang, t, rich } = useI18n();
  return (
    <p>
      {lang}|{t("common.done")}|{rich("common.paidBy", { methods: <b>X</b> })}
    </p>
  );
}

afterEach(() => languageStore.choose("en"));

describe("useI18n", () => {
  it("renders English without a provider", () => {
    expect(html(<Probe />)).toContain("en|Done|Paid by <b>X</b>");
  });

  it("rich returns keyed fragments", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    renderToString(<Probe />);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("LanguageProvider", () => {
  it("renders English on the server even after choosing Khmer", () => {
    languageStore.choose("km");
    expect(html(<LanguageProvider><Probe /></LanguageProvider>)).toContain("en|Done|Paid by <b>X</b>");
  });
});

describe("HeadingText", () => {
  it("puts a space between English parts", () => {
    expect(html(<HeadingText heading={heading} />)).toBe(
      'Book <span class="brand-gradient-text">a Court</span> Now',
    );
  });

  it("can put the gap inside the accent", () => {
    expect(html(<HeadingText heading={heading} gapInsideAccent />)).toBe(
      'Book<span class="brand-gradient-text"> a Court</span> Now',
    );
  });

  // Byte-for-byte against the markup each heading had before Khmer existed
  // (comment markers included), so English output is unchanged.
  it("matches the old sheet and Home headings, gap before the accent", () => {
    const sure = { before: "Are you", accent: "sure?", after: "" };
    expect(renderToString(<HeadingText heading={sure} />)).toBe(
      renderToString(<>Are you <span className="brand-gradient-text">sure?</span></>),
    );
    const failed = { before: "Top-up", accent: "failed", after: "" };
    expect(renderToString(<HeadingText heading={failed} accentClassName="text-danger-text" />)).toBe(
      renderToString(<>Top-up <span className="text-danger-text">failed</span></>),
    );
  });

  it("matches the old ScreenHeader, gap inside the accent", () => {
    const title = { before: "MY", accent: "BOOKINGS", after: "" };
    const accent = "BOOKINGS";
    expect(renderToString(<HeadingText heading={title} gapInsideAccent />)).toBe(
      renderToString(<>{"MY"}<span className="brand-gradient-text"> {accent}</span></>),
    );
  });
});
