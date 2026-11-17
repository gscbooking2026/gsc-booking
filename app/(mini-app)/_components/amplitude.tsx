"use client";

import { useEffect } from "react";
import useSWR from "swr";
import { Identify, identify, initAll, setUserId } from "@amplitude/unified";
import { customerFetcher } from "../_lib/api";
import type { CustomerProfile } from "../_lib/types";

/** Amplitude analytics for the Mini App only — initialised once in the browser. */
export function Amplitude() {
  useEffect(() => {
    // Production only: `pnpm dev` sends nothing.
    if (process.env.NODE_ENV !== "production") return;
    const key = process.env.NEXT_PUBLIC_AMPLITUDE_API_KEY;
    if (!key) {
      console.error("[amplitude] NEXT_PUBLIC_AMPLITUDE_API_KEY is not set — no events will be sent");
      return;
    }
    initAll(key, {
      serverZone: "US",
      // customers.id is a short number ("12"); Amplitude rejects user IDs
      // under 5 characters unless this is lowered.
      analytics: { autocapture: true, minIdLength: 1 },
      sessionReplay: { sampleRate: 1 },
    });
  }, []);

  // Same key as Home's useSWR, so it shares that request.
  const { data: me } = useSWR<{ customer: CustomerProfile }>(
    "/api/customer/me",
    customerFetcher,
  );
  const customerId = me?.customer.customerId;
  const name = me?.customer.name;

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !customerId) return;
    setUserId(customerId);
    if (name) identify(new Identify().set("name", name));
  }, [customerId, name]);

  return null;
}
