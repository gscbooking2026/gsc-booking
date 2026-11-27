import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireCustomerMock, listVisibleAnnouncementsMock } = vi.hoisted(() => ({
  requireCustomerMock: vi.fn(),
  listVisibleAnnouncementsMock: vi.fn(),
}));

vi.mock("@/lib/auth/customer-auth", () => ({ requireCustomer: requireCustomerMock }));
vi.mock("@/lib/core/announcements", () => ({ listVisibleAnnouncements: listVisibleAnnouncementsMock }));

const { GET } = await import("./route");

/** A row as Prisma returns it — everything on the table, staff note included. */
function row(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id: BigInt(id),
    uuid: "u",
    titleEn: `Title ${id}`,
    titleKm: null,
    descriptionEn: "<p>Body</p>",
    descriptionKm: null,
    banner: { name: "a.jpg", url: `https://x.supabase.co/storage/v1/object/public/announcements/images/${id}.jpg` },
    validFrom: null,
    validTo: null,
    seqNo: null,
    isActive: true,
    internalNote: "staff only",
    createdBy: BigInt(1),
    updatedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  requireCustomerMock.mockResolvedValue({ error: null });
});

describe("GET /api/customer/announcements", () => {
  it("sends only what the card and drawer show, in both languages", async () => {
    listVisibleAnnouncementsMock.mockResolvedValueOnce([row(12, { titleKm: "ចំណងជើង", descriptionKm: "<p>ខ្លឹមសារ</p>" })]);

    const body = await (await GET()).json();

    expect(body).toEqual({
      announcements: [
        {
          id: "12",
          bannerUrl: "https://x.supabase.co/storage/v1/object/public/announcements/images/12.jpg",
          videoUrl: null,
          title: { en: "Title 12", km: "ចំណងជើង" },
          description: { en: "<p>Body</p>", km: "<p>ខ្លឹមសារ</p>" },
        },
      ],
    });
  });

  it("sends the video's address when there is one, and null for a malformed one", async () => {
    const url = "https://x.supabase.co/storage/v1/object/public/announcements/videos/v.mp4";
    listVisibleAnnouncementsMock.mockResolvedValueOnce([
      row(1, { video: { name: "v.mp4", url } }),
      row(2, { video: { foo: 1 } }),
      row(3, { video: null }),
    ]);

    const body = await (await GET()).json();

    expect(body.announcements.map((a: { videoUrl: string | null }) => a.videoUrl)).toEqual([url, null, null]);
  });

  it("leaves out a row whose banner is missing or malformed", async () => {
    listVisibleAnnouncementsMock.mockResolvedValueOnce([row(1, { banner: null }), row(2, { banner: { foo: 1 } }), row(3)]);

    const body = await (await GET()).json();

    expect(body.announcements.map((a: { id: string }) => a.id)).toEqual(["3"]);
  });

  it("answers with the sign-in error and loads nothing when there's no customer", async () => {
    const denied = new Response(null, { status: 401 });
    requireCustomerMock.mockResolvedValueOnce({ error: denied });

    expect(await GET()).toBe(denied);
    expect(listVisibleAnnouncementsMock).not.toHaveBeenCalled();
  });
});
