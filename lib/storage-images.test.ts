import { beforeEach, describe, expect, it } from "vitest";
import {
  BRANCH_BANNER_TARGET,
  HOME_BANNER_TARGET,
  IMAGE_MAX_BYTES,
  VIDEO_MAX_BYTES,
  checkImage,
  checkVideo,
  imagePath,
  imagePathFromUrl,
  imagePublicUrl,
  imageSchema,
  readStoredImage,
  staleImagePath,
  videoPath,
} from "./storage-images";

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
});

describe("checkImage", () => {
  it("rejects other types, empty and too-big files", () => {
    expect(checkImage({ contentType: "image/gif", size: 10 })).toBe("Use a JPG, PNG or WebP image.");
    expect(checkImage({ contentType: "image/png", size: 0 })).toBe("That file is empty.");
    expect(checkImage({ contentType: "image/jpeg", size: IMAGE_MAX_BYTES + 1 })).toBe(
      "Images must be 5 MB or smaller.",
    );
  });

  it("accepts a JPG, PNG or WebP up to 5 MB", () => {
    expect(checkImage({ contentType: "image/png", size: 1000 })).toBeNull();
    expect(checkImage({ contentType: "image/webp", size: IMAGE_MAX_BYTES })).toBeNull();
  });
});

describe("paths and URLs", () => {
  it("stores files under <folder>/<id>.<ext>", () => {
    expect(imagePath(BRANCH_BANNER_TARGET, "image/webp", "abc")).toBe("banner/abc.webp");
    expect(imagePath(HOME_BANNER_TARGET, "image/jpeg", "abc")).toBe("home/abc.jpg");
  });

  it("round-trips a public URL to its bucket path", () => {
    expect(imagePublicUrl("branches", "banner/a.jpg")).toBe(
      "https://x.supabase.co/storage/v1/object/public/branches/banner/a.jpg",
    );
    expect(imagePathFromUrl("banners", imagePublicUrl("banners", "home/a.jpg"))).toBe("home/a.jpg");
  });

  it("returns null for URLs outside the bucket", () => {
    expect(imagePathFromUrl("branches", "https://evil.com/banner/a.jpg")).toBeNull();
    expect(imagePathFromUrl("branches", imagePublicUrl("branches", ""))).toBeNull();
    expect(imagePathFromUrl("banners", imagePublicUrl("branches", "banner/a.jpg"))).toBeNull();
  });
});

describe("imageSchema", () => {
  it("only accepts URLs uploaded to that bucket", () => {
    const branches = imageSchema("branches");
    expect(branches.safeParse({ name: "a.jpg", url: "https://evil.com/a.jpg" }).success).toBe(false);
    expect(branches.safeParse({ name: "a.jpg", url: imagePublicUrl("branches", "banner/a.jpg") }).success).toBe(true);
    expect(
      imageSchema("banners").safeParse({ name: "a.jpg", url: imagePublicUrl("branches", "banner/a.jpg") }).success,
    ).toBe(false);
  });
});

describe("readStoredImage", () => {
  it("reads a stored { name, url }", () => {
    expect(readStoredImage({ name: "a", url: "u" })).toEqual({ name: "a", url: "u" });
  });

  it("reads anything malformed as no image", () => {
    expect(readStoredImage("junk")).toBeNull();
    expect(readStoredImage(null)).toBeNull();
    expect(readStoredImage({ url: 1 })).toBeNull();
  });
});

describe("staleImagePath", () => {
  const a = () => ({ name: "a.jpg", url: imagePublicUrl("branches", "banner/a.jpg") });
  const b = () => ({ name: "b.jpg", url: imagePublicUrl("branches", "banner/b.jpg") });

  it("keeps the file when the image is unchanged or left out", () => {
    expect(staleImagePath("branches", a(), undefined)).toBeNull();
    expect(staleImagePath("branches", a(), a())).toBeNull();
    expect(staleImagePath("branches", null, b())).toBeNull();
  });

  it("returns the old file when the image is removed or replaced", () => {
    expect(staleImagePath("branches", a(), null)).toBe("banner/a.jpg");
    expect(staleImagePath("branches", a(), b())).toBe("banner/a.jpg");
  });

  it("never returns a file outside the bucket", () => {
    expect(staleImagePath("branches", { name: "x", url: "https://evil.com/x.jpg" }, null)).toBeNull();
    expect(staleImagePath("banners", a(), null)).toBeNull();
  });
});

describe("checkVideo", () => {
  it("accepts an MP4 up to 30 MB", () => {
    expect(checkVideo({ contentType: "video/mp4", size: 1000 })).toBeNull();
    expect(checkVideo({ contentType: "video/mp4", size: VIDEO_MAX_BYTES })).toBeNull();
    expect(VIDEO_MAX_BYTES).toBe(30 * 1024 * 1024);
  });

  it("rejects other types — iPhone .MOV included — empty and too-big files", () => {
    expect(checkVideo({ contentType: "video/quicktime", size: 10 })).toBe("Use an MP4 video.");
    expect(checkVideo({ contentType: "video/webm", size: 10 })).toBe("Use an MP4 video.");
    expect(checkVideo({ contentType: "image/png", size: 10 })).toBe("Use an MP4 video.");
    expect(checkVideo({ contentType: "video/mp4", size: 0 })).toBe("That file is empty.");
    expect(checkVideo({ contentType: "video/mp4", size: VIDEO_MAX_BYTES + 1 })).toBe("Videos must be 30 MB or smaller.");
  });
});

describe("videoPath", () => {
  it("is <folder>/<id>.mp4", () => {
    expect(videoPath({ bucket: "announcements", folder: "videos" }, "video/mp4", "abc")).toBe("videos/abc.mp4");
  });
});
