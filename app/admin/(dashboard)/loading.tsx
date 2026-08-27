import Image from "next/image";

export default function DashboardLoading() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F5F6F8]">
      <div className="relative flex h-16 w-16 items-center justify-center">
        <span className="brand-gradient-bg absolute inset-0 animate-spin rounded-full [mask:radial-gradient(farthest-side,transparent_calc(100%-3px),#000_calc(100%-3px))]" />
        <div className="relative h-11 w-11 overflow-hidden rounded-[11px] shadow-[0_8px_20px_rgba(0,0,0,0.15)]">
          <Image src="/brand/logo-mark.png" alt="" width={44} height={44} className="h-full w-full object-cover" />
        </div>
      </div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">The Grand Sports Center</p>
    </div>
  );
}
