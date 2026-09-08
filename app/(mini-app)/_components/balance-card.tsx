"use client";

import { toast } from "sonner";

/** The brand card: the one solid-gradient fill on My Bookings, with the
 *  balance as its hero number in the display face. Lives here, not Home —
 *  the mockup's screen 01 has no balance card at all. */
export function BalanceCard({ balance }: { balance: number }) {
  return (
    <div className="brand-gradient-bg card-shadow-lg mx-5 rounded-3xl p-5 text-white">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">
            Credit balance
          </p>
          <p className="mt-1 text-[34px] leading-none" style={{ fontFamily: "var(--font-display)" }}>
            ${balance.toFixed(2)}
          </p>
        </div>
        <button
          onClick={() => toast("In-app top-up is coming with ABA PayWay — for now, top up at the front desk.")}
          className="shrink-0 rounded-full border border-white/40 bg-white/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide"
        >
          Top up
        </button>
      </div>
    </div>
  );
}
