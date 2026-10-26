import { z } from "zod";
import { filter, map, uniq } from "lodash-es";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withActorNames } from "@/lib/core/actors";
import { getLiveCourtsSnapshot } from "@/lib/core/live-courts";
import { maskPhone } from "@/lib/phone";

/**
 * Live panels (2026-10-24): one venue display showing an ordered set of one
 * branch's courts at /admin/panel/{id}/live. Display-only configuration — nothing
 * here writes bookings, payments or prices. See docs/live-courts-panels/PLAN.md.
 */

/** `layout` is how many court columns the live screen shows at once; a panel with
 *  more courts rotates through them a page at a time. Mirrors the
 *  panels_layout_check constraint in the migration. */
export const PANEL_COLUMNS_MIN = 1;
export const PANEL_COLUMNS_MAX = 8;
export const PANEL_COLUMNS_DEFAULT = 4;

const nameSchema = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(40, "Name must be 40 characters or fewer");
const layoutSchema = z
  .number({ message: "Choose how many columns" })
  .int("Choose how many columns")
  .min(PANEL_COLUMNS_MIN, `Columns must be ${PANEL_COLUMNS_MIN}–${PANEL_COLUMNS_MAX}`)
  .max(PANEL_COLUMNS_MAX, `Columns must be ${PANEL_COLUMNS_MIN}–${PANEL_COLUMNS_MAX}`);
const idSchema = z.string().regex(/^\d+$/, "Invalid id");

export const panelCreateSchema = z.object({
  name: nameSchema,
  branchId: z.string().min(1, "Branch is required").regex(/^\d+$/, "Invalid branch"),
  layout: layoutSchema,
});

/** `courtIds` is the panel's full ordered court list — it replaces the saved one
 *  wholesale, never merges. The branch can't be changed after create. */
export const panelUpdateSchema = z.object({
  name: nameSchema.optional(),
  layout: layoutSchema.optional(),
  isActive: z.boolean().optional(),
  courtIds: z
    .array(idSchema)
    .max(200)
    .refine((ids) => uniq(ids).length === ids.length, "A court can only be on a panel once")
    .optional(),
});

export type PanelCreateInput = z.infer<typeof panelCreateSchema>;
export type PanelUpdateInput = z.infer<typeof panelUpdateSchema>;

export class PanelError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const panelInclude = {
  branch: { select: { id: true, name: true } },
  courts: {
    orderBy: { position: "asc" },
    include: { court: { select: { id: true, code: true, branchId: true, isActive: true, deletedAt: true } } },
  },
} satisfies Prisma.PanelInclude;

type PanelRow = Prisma.PanelGetPayload<{ include: typeof panelInclude }>;

/** A court stays on a panel only while it is still a live court of the panel's
 *  branch. One that was deleted, deactivated or moved to another branch is skipped
 *  here rather than cleaned up — its bookings are never touched, and the next save
 *  of the panel drops the row for good. */
function shownCourts(panel: PanelRow) {
  return filter(
    panel.courts,
    ({ court }) => court.deletedAt == null && court.isActive && court.branchId === panel.branchId,
  );
}

/** Positions are re-counted over the courts actually shown, so they stay 0..n-1
 *  even when a skipped court left a gap. */
function toPanel(panel: PanelRow) {
  return {
    ...panel,
    courts: map(shownCourts(panel), ({ court }, position) => ({ id: court.id, code: court.code, position })),
  };
}

export async function listPanels() {
  const panels = await prisma.panel.findMany({
    where: { deletedAt: null },
    orderBy: [{ seqNo: "asc" }, { id: "asc" }],
    include: panelInclude,
  });
  return withActorNames(map(panels, toPanel));
}

export async function getPanel(id: bigint) {
  const panel = await prisma.panel.findFirst({ where: { id, deletedAt: null }, include: panelInclude });
  return panel ? toPanel(panel) : null;
}

/** Creates the panel with no courts — the admin adds them on the panel page. New
 *  panels go to the end of the list. */
export async function createPanel(input: PanelCreateInput, createdBy: bigint) {
  const branchId = BigInt(input.branchId);
  const branch = await prisma.branch.findFirst({ where: { id: branchId, deletedAt: null }, select: { id: true } });
  if (!branch) throw new PanelError("Branch not found", 400);

  const last = await prisma.panel.aggregate({ _max: { seqNo: true } });
  const panel = await prisma.panel.create({
    data: {
      name: input.name,
      branchId,
      layout: input.layout,
      seqNo: (last._max.seqNo ?? -1) + 1,
      isActive: true,
      createdBy,
    },
    include: panelInclude,
  });
  return toPanel(panel);
}

/**
 * Saves name / layout / active and, when `courtIds` is given, replaces the court
 * list — all in one transaction, so a failure leaves the saved panel exactly as it
 * was. Deleting then re-inserting the rows is what lets positions swap freely
 * without tripping the (panel_id, position) unique index mid-save.
 */
export async function updatePanel(id: bigint, input: PanelUpdateInput, updatedBy: bigint) {
  return prisma.$transaction(async (tx) => {
    const panel = await tx.panel.findFirst({ where: { id, deletedAt: null }, select: { id: true, branchId: true } });
    if (!panel) throw new PanelError("Panel not found", 404);

    if (input.courtIds) {
      const courtIds = map(input.courtIds, (c) => BigInt(c));
      const valid = await tx.court.findMany({
        where: { id: { in: courtIds }, branchId: panel.branchId, isActive: true, deletedAt: null },
        select: { id: true },
      });
      if (valid.length !== courtIds.length) {
        throw new PanelError("Every court must be an active court of this panel's branch", 400);
      }
      await tx.panelCourt.deleteMany({ where: { panelId: id } });
      if (courtIds.length > 0) {
        await tx.panelCourt.createMany({
          data: map(courtIds, (courtId, position) => ({ panelId: id, courtId, position })),
        });
      }
    }

    const saved = await tx.panel.update({
      where: { id },
      data: { name: input.name, layout: input.layout, isActive: input.isActive, updatedBy },
      include: panelInclude,
    });
    return toPanel(saved);
  });
}

export async function deletePanel(id: bigint) {
  const panel = await prisma.panel.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  if (!panel) throw new PanelError("Panel not found", 404);
  await prisma.panel.update({ where: { id }, data: { deletedAt: new Date() } });
}

/**
 * Everything the live screen draws for one panel on one date. Bookings, blocks and
 * prices come from the same snapshot the Live Courts board uses, scoped to the
 * panel's branch and then narrowed to the panel's courts in panel order — so the
 * two screens can never disagree about a slot. The snapshot carries no booking
 * total or customer phone, so both are looked up once here and attached to each
 * booked cell — the phone already masked (maskPhone), since this screen is a venue
 * TV and the full number never needs to leave the server.
 * `panels` is the short list for the screen's panel switcher.
 */
export async function getPanelScreen(id: bigint, date: Date) {
  const panel = await getPanel(id);
  if (!panel) throw new PanelError("Panel not found", 404);

  const [snapshot, panels] = await Promise.all([
    getLiveCourtsSnapshot(date, { branchId: panel.branch.id }),
    prisma.panel.findMany({
      where: { deletedAt: null },
      orderBy: [{ seqNo: "asc" }, { id: "asc" }],
      select: { id: true, name: true, isActive: true },
    }),
  ]);

  const snapshotById = new Map(map(snapshot.courts, (c) => [c.id, c]));
  const courts = filter(
    map(panel.courts, (c) => snapshotById.get(c.id.toString())),
    (c): c is NonNullable<typeof c> => c != null,
  );

  const bookingIds = uniq(
    filter(
      map(
        courts.flatMap((c) => c.hours),
        (h) => h.booking?.id,
      ),
      (v): v is string => v != null,
    ),
  );
  const extras = bookingIds.length
    ? await prisma.booking.findMany({
        where: { id: { in: map(bookingIds, (b) => BigInt(b)) } },
        select: { id: true, total: true, customer: { select: { phone: true } } },
      })
    : [];
  const extraById = new Map(
    map(extras, (b) => [b.id.toString(), { total: b.total.toString(), phone: maskPhone(b.customer.phone) }]),
  );

  return {
    panel,
    panels,
    courts: map(courts, (court) => ({
      ...court,
      hours: map(court.hours, (h) =>
        h.booking
          ? {
              ...h,
              booking: {
                ...h.booking,
                total: extraById.get(h.booking.id)?.total ?? null,
                phone: extraById.get(h.booking.id)?.phone ?? null,
              },
            }
          : h,
      ),
    })),
  };
}
