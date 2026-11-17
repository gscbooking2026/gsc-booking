import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HeadingText } from "./heading-text";

// A server render is always English (see LanguageProvider), so Khmer is
// reached by stubbing the hook; provider.test.tsx covers the English case.
vi.mock("./provider", () => ({ useI18n: () => ({ lang: "km" }) }));

describe("HeadingText in Khmer", () => {
  it("writes no space between parts", () => {
    const heading = { before: "A", accent: "B", after: "C" };
    expect(renderToString(<HeadingText heading={heading} />)).toBe(
      'A<span class="brand-gradient-text">B</span>C',
    );
  });

  it("writes no space with the gap inside the accent either", () => {
    const heading = { before: "A", accent: "B", after: "C" };
    expect(renderToString(<HeadingText heading={heading} gapInsideAccent />)).toBe(
      'A<span class="brand-gradient-text">B</span>C',
    );
  });

  it("takes the accent class", () => {
    const html = renderToString(<HeadingText heading={{ before: "", accent: "B", after: "" }} accentClassName="x" />);
    expect(html).toBe('<span class="x">B</span>');
  });
});
