import { beforeEach, describe, expect, it } from "vitest";
import {
  BRANCH_IMAGE_MAX_BYTES,
  branchImagePath,
  branchImagePathFromUrl,
  branchImagePublicUrl,
  branchImageSchema,
  checkBranchImage,
  readBranchBanner,
  staleBannerPath,
} from "./branch-images";

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
});

describe("checkBranchImage", () => {
  it("rejects other types, empty and too-big files", () => {
    expect(checkBranchImage({ contentType: "image/gif", size: 10 })).toBe("Use a JPG, PNG or WebP image.");
    expect(checkBranchImage({ contentType: "image/png", size: 0 })).toBe("That file is empty.");
    expect(checkBranchImage({ contentType: "image/jpeg", size: BRANCH_IMAGE_MAX_BYTES + 1 })).toBe(
      "Images must be 5 MB or smaller.",
    );
  });

  it("accepts a JPG, PNG or WebP up to 5 MB", () => {
    expect(checkBranchImage({ contentType: "image/png", size: 1000 })).toBeNull();
    expect(checkBranchImage({ contentType: "image/webp", size: BRANCH_IMAGE_MAX_BYTES })).toBeNull();
  });
});

describe("paths and URLs", () => {
  it("stores banners under banner/<id>.<ext>", () => {
    expect(branchImagePath("image/webp", "abc")).toBe("banner/abc.webp");
    expect(branchImagePath("image/jpeg", "abc")).toBe("banner/abc.jpg");
  });

  it("round-trips a public URL to its bucket path", () => {
    expect(branchImagePublicUrl("banner/a.jpg")).toBe(
      "https://x.supabase.co/storage/v1/object/public/branches/banner/a.jpg",
    );
    expect(branchImagePathFromUrl(branchImagePublicUrl("banner/a.jpg"))).toBe("banner/a.jpg");
  });

  it("returns null for URLs outside the bucket", () => {
    expect(branchImagePathFromUrl("https://evil.com/banner/a.jpg")).toBeNull();
    expect(branchImagePathFromUrl(branchImagePublicUrl(""))).toBeNull();
  });
});

describe("branchImageSchema", () => {
  it("only accepts URLs uploaded to our bucket", () => {
    expect(branchImageSchema.safeParse({ name: "a.jpg", url: "https://evil.com/a.jpg" }).success).toBe(false);
    expect(branchImageSchema.safeParse({ name: "a.jpg", url: branchImagePublicUrl("banner/a.jpg") }).success).toBe(
      true,
    );
  });
});

describe("readBranchBanner", () => {
  it("reads a stored { name, url }", () => {
    expect(readBranchBanner({ name: "a", url: "u" })).toEqual({ name: "a", url: "u" });
  });

  it("reads anything malformed as no banner", () => {
    expect(readBranchBanner("junk")).toBeNull();
    expect(readBranchBanner(null)).toBeNull();
    expect(readBranchBanner({ url: 1 })).toBeNull();
  });
});

describe("staleBannerPath", () => {
  const a = () => ({ name: "a.jpg", url: branchImagePublicUrl("banner/a.jpg") });
  const b = () => ({ name: "b.jpg", url: branchImagePublicUrl("banner/b.jpg") });

  it("keeps the file when the banner is unchanged or left out", () => {
    expect(staleBannerPath(a(), undefined)).toBeNull();
    expect(staleBannerPath(a(), a())).toBeNull();
    expect(staleBannerPath(null, b())).toBeNull();
  });

  it("returns the old file when the banner is removed or replaced", () => {
    expect(staleBannerPath(a(), null)).toBe("banner/a.jpg");
    expect(staleBannerPath(a(), b())).toBe("banner/a.jpg");
  });

  it("never returns a file outside the bucket", () => {
    expect(staleBannerPath({ name: "x", url: "https://evil.com/x.jpg" }, null)).toBeNull();
  });
});
