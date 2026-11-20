import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, removeImages } = vi.hoisted(() => ({
  db: {
    homeBanner: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  },
  removeImages: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/core/image-storage", () => ({ removeImages }));

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
const { homeBannerInputSchema, listLiveHomeBanners, updateHomeBanner } = await import("./home-banners");
const { imagePublicUrl } = await import("@/lib/storage-images");

const image = (path: string) => ({ name: "a.jpg", url: imagePublicUrl("banners", path) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("homeBannerInputSchema", () => {
  it("requires an image uploaded to the banners bucket", () => {
    expect(homeBannerInputSchema.safeParse({ seqNo: 0 }).success).toBe(false);
    expect(
      homeBannerInputSchema.safeParse({ image: { name: "a", url: imagePublicUrl("branches", "banner/a.jpg") }, seqNo: 0 })
        .success,
    ).toBe(false);
    expect(homeBannerInputSchema.safeParse({ image: image("home/a.jpg"), seqNo: 0 }).success).toBe(true);
  });

  it("treats Seq no as optional", () => {
    expect(homeBannerInputSchema.safeParse({ image: image("home/a.jpg") }).success).toBe(true);
    expect(homeBannerInputSchema.safeParse({ image: image("home/a.jpg"), seqNo: null }).success).toBe(true);
  });

  it("rejects a negative or fractional order", () => {
    expect(homeBannerInputSchema.safeParse({ image: image("home/a.jpg"), seqNo: -1 }).success).toBe(false);
    expect(homeBannerInputSchema.safeParse({ image: image("home/a.jpg"), seqNo: 1.5 }).success).toBe(false);
  });
});

describe("listLiveHomeBanners", () => {
  it("returns active, not-deleted banners by order then id", async () => {
    db.homeBanner.findMany.mockResolvedValue([]);
    await listLiveHomeBanners();
    expect(db.homeBanner.findMany).toHaveBeenCalledWith({
      where: { deletedAt: null, isActive: true },
      orderBy: [{ seqNo: { sort: "asc", nulls: "last" } }, { id: "asc" }],
    });
  });
});

describe("updateHomeBanner", () => {
  it("deletes the old file when the image is replaced", async () => {
    db.homeBanner.findUnique.mockResolvedValue({ image: image("home/old.jpg") });
    db.homeBanner.update.mockResolvedValue({});
    await updateHomeBanner(BigInt(1), { image: image("home/new.jpg"), seqNo: 0 }, BigInt(9));
    expect(removeImages).toHaveBeenCalledWith("banners", ["home/old.jpg"]);
  });

  it("keeps the file when the image is unchanged", async () => {
    db.homeBanner.findUnique.mockResolvedValue({ image: image("home/old.jpg") });
    db.homeBanner.update.mockResolvedValue({});
    await updateHomeBanner(BigInt(1), { image: image("home/old.jpg"), seqNo: 2 }, BigInt(9));
    expect(removeImages).not.toHaveBeenCalled();
  });
});
