/** The brand card: the one solid-gradient fill on the home screen, with the
 *  balance as its hero number in the display face. */
export function BalanceCard({ balance }: { balance: number }) {
  return (
    <div className="brand-gradient-bg mx-5 rounded-3xl p-5 text-white">
      <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">Credit balance</p>
      <p className="mt-1 text-[34px] leading-none" style={{ fontFamily: "var(--font-display)" }}>
        ${balance.toFixed(2)}
      </p>
      <p className="mt-2 text-[12px] opacity-80">
        Top up at the front desk — in-app top-up is coming with ABA PayWay.
      </p>
    </div>
  );
}
