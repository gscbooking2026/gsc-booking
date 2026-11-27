import { describe, expect, it } from "vitest";
import { stripForeignImages } from "./rich-text-images";

const ours = (src: string) => src.startsWith("https://ok/");

describe("stripForeignImages", () => {
  it("keeps our photos and the text around them", () => {
    const html = '<p>a</p><img src="https://ok/a.jpg" alt="x"><p>b</p>';
    expect(stripForeignImages(html, ours)).toBe(html);
  });

  it("removes a photo pasted from another site, whatever the quotes or case", () => {
    expect(stripForeignImages('<p>a</p><img class="x" src="https://fb.example/a.jpg"><p>b</p>', ours)).toBe("<p>a</p><p>b</p>");
    expect(stripForeignImages("<IMG SRC='https://fb.example/a.jpg' />", ours)).toBe("");
  });

  it("removes embedded and source-less photos", () => {
    expect(stripForeignImages('<img src="data:image/png;base64,AAAA">', ours)).toBe("");
    expect(stripForeignImages("<img alt='x'>", ours)).toBe("");
  });

  // Facebook, Telegram Web and WhatsApp Web draw each emoji as a small picture
  // whose alt is the emoji itself.
  it("turns an emoji picture from another site back into the emoji", () => {
    const fire = '<img height="16" width="16" alt="🔥" src="https://static.fb.example/emoji/1f525.png">';
    expect(stripForeignImages(`<p>${fire} 8 SPOTS LEFT ${fire}</p>`, ours)).toBe("<p>🔥 8 SPOTS LEFT 🔥</p>");
    expect(stripForeignImages("<img src='https://x.example/e.png' alt='👨‍👩‍👧'>", ours)).toBe("👨‍👩‍👧");
    expect(stripForeignImages('<img alt="🇰🇭" src="https://x.example/kh.png">', ours)).toBe("🇰🇭");
    expect(stripForeignImages('<img alt="1️⃣" src="https://x.example/1.png">', ours)).toBe("1️⃣");
  });

  it("still drops a foreign photo whose alt is words or a plain number", () => {
    expect(stripForeignImages('<img alt="Court 5 🔥" src="https://fb.example/a.jpg">', ours)).toBe("");
    expect(stripForeignImages('<img alt="12" src="https://fb.example/a.jpg">', ours)).toBe("");
  });

  it("leaves text that only mentions img alone", () => {
    expect(stripForeignImages("<p>img tags</p>", ours)).toBe("<p>img tags</p>");
  });
});
