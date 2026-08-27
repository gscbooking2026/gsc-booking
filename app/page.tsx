import Image from "next/image";
import Link from "next/link";

export default function RootPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#F5F6F8] px-6 text-center">
      <div className="h-14 w-14 overflow-hidden rounded-2xl shadow-[0_8px_20px_rgba(0,0,0,0.15)]">
        <Image src="/brand/logo-mark.png" alt="Grand Sports Center" width={56} height={56} className="h-full w-full object-cover" />
      </div>
      <h1 className="text-[22px] uppercase text-[#16151F]" style={{ fontFamily: "var(--font-display)" }}>
        The Grand Sports Center
      </h1>
      <p className="max-w-sm text-[13.5px] text-[#6B685F]">
        Online booking is coming soon. In the meantime, staff can manage bookings from the admin portal.
      </p>
      <Link
        href="/admin"
        className="brand-gradient-bg mt-2 rounded-full px-5 py-2.5 text-[12.5px] font-bold uppercase tracking-wide text-white shadow-[0_10px_24px_-8px_rgba(30,63,191,0.5)]"
      >
        Staff Portal
      </Link>
    </div>
  );
}
