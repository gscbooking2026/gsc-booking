"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { customerFetcher } from "./api";
import { translateNow } from "../_i18n/store";
import type { TextKey } from "../_i18n/types";

/**
 * An old booking id → its current version (Modify v2, 2026-11-12). A change
 * gives the booking a new row (same number, new id), so a Telegram link or a
 * Back press can land on an id the list no longer has. When `listIds` is in
 * and lacks `id`, asks GET /api/customer/bookings/[id]/active and replaces
 * the route with `pathFor(newId)`. `enabled` false holds it — a change
 * being paid or just applied is what retired the id.
 *
 * `pending` is true while it looks or is about to move — show a loading
 * state, not "can't be found". `notice`, when given, is toasted once as it
 * moves.
 */
export function useActiveBookingRedirect(
  id: string,
  listIds: string[] | undefined,
  enabled: boolean,
  pathFor: (activeId: string) => string,
  notice?: TextKey,
): { pending: boolean } {
  const router = useRouter();
  const missing = !!listIds && !listIds.includes(id);
  const { data, error } = useSWR<{ id: string }>(
    enabled && missing ? `/api/customer/bookings/${id}/active` : null,
    customerFetcher,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const target = enabled && missing && data && data.id !== id ? data.id : null;
  const path = target ? pathFor(target) : null;

  // Once per destination: Strict Mode runs the effect twice.
  const noticedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!path) return;
    if (notice && noticedRef.current !== path) {
      noticedRef.current = path;
      toast.info(translateNow(notice));
    }
    router.replace(path);
  }, [path, router, notice]);

  return { pending: enabled && missing && ((!data && !error) || !!target) };
}
