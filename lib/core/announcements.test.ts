import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, removeImages } = vi.hoisted(() => ({
  db: {
    announcement: {
      count: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    user: { findMany: vi.fn() },
  },
  removeImages: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/core/image-storage", () => ({ removeImages }));

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://x.supabase.co";
const { Prisma } = await import("@prisma/client");
const {
  announcementInputSchema,
  announcementListOrderBy,
  announcementListQuerySchema,
  createAnnouncement,
  listAnnouncementsPage,
  listVisibleAnnouncements,
  updateAnnouncement,
  visibleAnnouncementsWhere,
} = await import("./announcements");
const { imagePublicUrl } = await import("@/lib/storage-images");

const banner = (path = "images/a.jpg") => ({ name: "a.jpg", url: imagePublicUrl("announcements", path) });
const minimal = { banner: banner(), titleEn: "Court 5 opens" };
const video = (path = "videos/v.mp4") => ({ name: "v.mp4", url: imagePublicUrl("announcements", path) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("announcementInputSchema", () => {
  it("needs only a banner and an English title", () => {
    expect(announcementInputSchema.safeParse(minimal).success).toBe(true);
  });

  it("trims the English title and refuses a blank one", () => {
    expect(announcementInputSchema.parse({ ...minimal, titleEn: "  Court 5  " }).titleEn).toBe("Court 5");
    expect(announcementInputSchema.safeParse({ ...minimal, titleEn: "   " }).success).toBe(false);
  });

  it("refuses no banner, and a banner uploaded somewhere else", () => {
    expect(announcementInputSchema.safeParse({ titleEn: "Court 5" }).success).toBe(false);
    expect(
      announcementInputSchema.safeParse({
        ...minimal,
        banner: { name: "a.jpg", url: imagePublicUrl("banners", "home/a.jpg") },
      }).success,
    ).toBe(false);
  });

  it("refuses a title that is only zero-width spaces, and blanks such a Khmer title", () => {
    expect(announcementInputSchema.safeParse({ ...minimal, titleEn: "\u200B \u200B" }).success).toBe(false);
    expect(announcementInputSchema.parse({ ...minimal, titleKm: " \u200B " }).titleKm).toBe("");
  });

  it.each([
    "images/../../../../functions/v1/x",
    "images/..%2f..%2fbanners/home/a.jpg",
    "images/a.jpg?x=1",
    "images/a.gif",
    "other/a.jpg",
    "images/sub/a.jpg",
  ])("refuses a banner at %o — not where uploads go", (path) => {
    expect(
      announcementInputSchema.safeParse({ ...minimal, banner: { name: "a.jpg", url: imagePublicUrl("announcements", path) } })
        .success,
    ).toBe(false);
  });

  it("takes an optional video from the videos folder", () => {
    expect(announcementInputSchema.parse({ ...minimal, video: video() }).video).toEqual(video());
    expect(announcementInputSchema.safeParse({ ...minimal, video: null }).success).toBe(true);
  });

  it.each([
    "images/a.jpg",
    "images/v.mp4",
    "videos/v.mov",
    "videos/v.webm",
    "videos/../images/a.jpg",
    "videos/sub/v.mp4",
    "videos/v.mp4?x=1",
  ])("refuses a video at %o — not where video uploads go", (path) => {
    expect(announcementInputSchema.safeParse({ ...minimal, video: video(path) }).success).toBe(false);
  });

  it("refuses a video uploaded somewhere else", () => {
    expect(
      announcementInputSchema.safeParse({ ...minimal, video: { name: "v.mp4", url: "https://evil.example/videos/v.mp4" } })
        .success,
    ).toBe(false);
  });

  it("refuses a video as the banner", () => {
    expect(announcementInputSchema.safeParse({ ...minimal, banner: video() }).success).toBe(false);
  });

  it("refuses Valid to before Valid from, down to the minute, and says so", () => {
    const parsed = announcementInputSchema.safeParse({ ...minimal, validFrom: "2026-12-31T09:00", validTo: "2026-12-31T08:59" });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe("Valid to can't be before Valid from");
  });

  it("accepts the same minute twice, one date alone, and no dates", () => {
    expect(announcementInputSchema.safeParse({ ...minimal, validFrom: "2026-12-31T09:00", validTo: "2026-12-31T09:00" }).success).toBe(true);
    expect(announcementInputSchema.safeParse({ ...minimal, validTo: "2026-12-31T23:59" }).success).toBe(true);
    expect(announcementInputSchema.safeParse({ ...minimal, validFrom: null, validTo: null }).success).toBe(true);
  });

  it.each([
    "31/12/2026 09:00",
    "2026-13-01T09:00",
    "2026-02-30T09:00",
    "2026-12-01T24:00",
    "2026-12-01T09:60",
    "2026-12-01",
    "2026-12-01T09:00:00.000Z",
    "tomorrow",
  ])("refuses the date and time %o", (validFrom) => {
    expect(announcementInputSchema.safeParse({ ...minimal, validFrom }).success).toBe(false);
  });

  it("refuses a negative or fractional Seq no", () => {
    expect(announcementInputSchema.safeParse({ ...minimal, seqNo: -1 }).success).toBe(false);
    expect(announcementInputSchema.safeParse({ ...minimal, seqNo: 1.5 }).success).toBe(false);
    expect(announcementInputSchema.safeParse({ ...minimal, seqNo: 0 }).success).toBe(true);
  });

  it("refuses a description past the limit", () => {
    expect(announcementInputSchema.safeParse({ ...minimal, descriptionEn: "a".repeat(50_001) }).success).toBe(false);
  });
});

describe("announcementListQuerySchema", () => {
  it("defaults to the first 25, newest first", () => {
    expect(announcementListQuerySchema.parse({ limit: "25" })).toEqual({ limit: 25, offset: 0, sort: "id", dir: "desc" });
  });

  it("refuses a sort the list doesn't have", () => {
    expect(announcementListQuerySchema.safeParse({ limit: "25", sort: "status" }).success).toBe(false);
  });
});

describe("announcementListOrderBy", () => {
  it("sorts Title on the English title", () => {
    expect(announcementListOrderBy("title", "asc")).toEqual([{ titleEn: "asc" }, { id: "desc" }]);
  });

  it("keeps blank Seq no last both ways", () => {
    expect(announcementListOrderBy("seqNo", "asc")[0]).toEqual({ seqNo: { sort: "asc", nulls: "last" } });
    expect(announcementListOrderBy("seqNo", "desc")[0]).toEqual({ seqNo: { sort: "desc", nulls: "last" } });
  });
});

describe("listAnnouncementsPage", () => {
  it("returns the page and the total", async () => {
    db.announcement.count.mockResolvedValueOnce(12);
    db.announcement.findMany.mockResolvedValueOnce([{ id: BigInt(3), titleEn: "A", createdBy: null, updatedBy: null }]);
    db.user.findMany.mockResolvedValue([]);

    const page = await listAnnouncementsPage(
      announcementListQuerySchema.parse({ limit: "10", offset: "10", sort: "title", dir: "asc" }),
    );

    expect(page.total).toBe(12);
    expect(page.announcements[0]).toMatchObject({ titleEn: "A", createdByName: null });
    expect(db.announcement.findMany).toHaveBeenLastCalledWith({
      where: { deletedAt: null },
      orderBy: [{ titleEn: "asc" }, { id: "desc" }],
      skip: 10,
      take: 10,
    });
  });
});

describe("what customers see", () => {
  it("is active, not deleted, with a banner, and inside its valid time — both end minutes included", () => {
    // 14:30:45 at the venue: an announcement valid to 14:30 still shows.
    const minute = new Date("2026-12-31T07:30:00.000Z");
    expect(visibleAnnouncementsWhere(new Date("2026-12-31T07:30:45.000Z"))).toEqual({
      deletedAt: null,
      isActive: true,
      banner: { not: Prisma.DbNull },
      AND: [
        { OR: [{ validFrom: null }, { validFrom: { lte: minute } }] },
        { OR: [{ validTo: null }, { validTo: { gte: minute } }] },
      ],
    });
  });

  it("comes in Seq no order, blanks last, then newest first", async () => {
    const now = new Date("2026-12-31T07:30:00.000Z");
    db.announcement.findMany.mockResolvedValueOnce([]);
    await listVisibleAnnouncements(now);
    expect(db.announcement.findMany).toHaveBeenCalledWith({
      where: visibleAnnouncementsWhere(now),
      orderBy: [{ seqNo: { sort: "asc", nulls: "last" } }, { id: "desc" }],
    });
  });
});

describe("createAnnouncement", () => {
  it("cleans the descriptions and blanks what is empty", async () => {
    db.announcement.create.mockResolvedValueOnce({ id: BigInt(1) });
    const input = announcementInputSchema.parse({
      ...minimal,
      titleKm: "   ",
      descriptionEn: '<p onclick="x()">a</p><script>b</script>',
      descriptionKm: "<p></p>",
      validFrom: "2026-12-01T09:00",
      validTo: "2026-12-31T23:59",
      internalNote: "",
    });

    await createAnnouncement(input, BigInt(7));

    expect(db.announcement.create).toHaveBeenCalledWith({
      data: {
        banner: minimal.banner,
        video: Prisma.DbNull,
        titleEn: "Court 5 opens",
        titleKm: null,
        descriptionEn: "<p>a</p>",
        descriptionKm: null,
        // Typed in venue time (UTC+7), saved as the instant.
        validFrom: new Date("2026-12-01T02:00:00.000Z"),
        validTo: new Date("2026-12-31T16:59:00.000Z"),
        seqNo: null,
        isActive: true,
        internalNote: null,
        createdBy: BigInt(7),
      },
    });
  });

  it("saves the video when there is one", async () => {
    db.announcement.create.mockResolvedValueOnce({ id: BigInt(1) });

    await createAnnouncement(announcementInputSchema.parse({ ...minimal, video: video() }), BigInt(7));

    expect(db.announcement.create.mock.calls[0][0].data.video).toEqual(video());
  });

  it("keeps a photo from our storage and drops one from anywhere else", async () => {
    db.announcement.create.mockResolvedValueOnce({ id: BigInt(1) });
    const mine = imagePublicUrl("announcements", "images/in-text.jpg");
    const input = announcementInputSchema.parse({
      ...minimal,
      descriptionEn: `<p>a</p><img src="${mine}"><img src="https://evil.example/x.jpg">`,
    });

    await createAnnouncement(input, BigInt(7));

    const saved = db.announcement.create.mock.calls[0][0].data.descriptionEn as string;
    expect(saved).toContain(mine);
    expect(saved).not.toContain("evil.example");
  });
});

describe("photos inside a description", () => {
  it.each(["images/../../../../functions/v1/x", "images/..%2f..%2fbanners/home/a.jpg", "images/a.jpg?x=1"])(
    "drops one that points outside the upload folder: %o",
    async (path) => {
      db.announcement.create.mockResolvedValueOnce({ id: BigInt(1) });
      const input = announcementInputSchema.parse({
        ...minimal,
        descriptionEn: `<p>a</p><img src="${imagePublicUrl("announcements", path)}">`,
      });

      await createAnnouncement(input, BigInt(7));

      expect(db.announcement.create.mock.calls[0][0].data.descriptionEn).toBe("<p>a</p>");
    },
  );
});

describe("updateAnnouncement", () => {
  it("deletes the banner file it replaced", async () => {
    db.announcement.findUnique.mockResolvedValueOnce({ banner: banner("images/old.jpg") });
    db.announcement.update.mockResolvedValueOnce({ id: BigInt(1) });

    await updateAnnouncement(BigInt(1), announcementInputSchema.parse({ ...minimal, banner: banner("images/new.jpg") }), BigInt(7));

    expect(removeImages).toHaveBeenCalledWith("announcements", ["images/old.jpg"]);
    expect(db.announcement.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: BigInt(1) }, data: expect.objectContaining({ updatedBy: BigInt(7) }) }),
    );
  });

  it("deletes the video file it replaced", async () => {
    db.announcement.findUnique.mockResolvedValueOnce({ banner: banner(), video: video("videos/old.mp4") });
    db.announcement.update.mockResolvedValueOnce({ id: BigInt(1) });

    await updateAnnouncement(BigInt(1), announcementInputSchema.parse({ ...minimal, video: video("videos/new.mp4") }), BigInt(7));

    expect(removeImages).toHaveBeenCalledWith("announcements", ["videos/old.mp4"]);
  });

  it("deletes the video file when the video is taken off", async () => {
    db.announcement.findUnique.mockResolvedValueOnce({ banner: banner(), video: video() });
    db.announcement.update.mockResolvedValueOnce({ id: BigInt(1) });

    await updateAnnouncement(BigInt(1), announcementInputSchema.parse({ ...minimal, video: null }), BigInt(7));

    expect(removeImages).toHaveBeenCalledWith("announcements", ["videos/v.mp4"]);
    expect(db.announcement.update.mock.calls[0][0].data.video).toBe(Prisma.DbNull);
  });

  it("leaves both files alone when neither changed", async () => {
    db.announcement.findUnique.mockResolvedValueOnce({ banner: banner(), video: video() });
    db.announcement.update.mockResolvedValueOnce({ id: BigInt(1) });

    await updateAnnouncement(BigInt(1), announcementInputSchema.parse({ ...minimal, video: video() }), BigInt(7));

    expect(removeImages).not.toHaveBeenCalled();
  });

  it("leaves the file alone when the banner is unchanged", async () => {
    db.announcement.findUnique.mockResolvedValueOnce({ banner: banner() });
    db.announcement.update.mockResolvedValueOnce({ id: BigInt(1) });

    await updateAnnouncement(BigInt(1), announcementInputSchema.parse(minimal), BigInt(7));

    expect(removeImages).not.toHaveBeenCalled();
  });
});
