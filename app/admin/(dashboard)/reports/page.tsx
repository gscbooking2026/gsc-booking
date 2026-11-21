import Link from "next/link";
import { map } from "lodash-es";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../_components/access-denied";

const REPORT_LINKS = [
  // Hidden while the report is unfinished (2026-11-21) — see daily-sales/page.tsx.
  // {
  //   href: "/admin/reports/daily-sales",
  //   label: "Daily Sales",
  //   description: "End-of-day sales per branch, printable like a receipt",
  // },
  {
    href: "/admin/reports/coupon-usage",
    label: "Coupon Usage",
    description: "Redemptions and discount totals per coupon",
  },
  {
    href: "/admin/reports/customer-credit",
    label: "Customer Credit",
    description: "Balance, credits in/out per customer",
  },
  {
    href: "/admin/reports/customer-bookings",
    label: "Customer Bookings",
    description: "Booking counts and spend per customer",
  },
  {
    href: "/admin/reports/customer-payments",
    label: "Customer Payments",
    description: "Payment transactions, filterable by date and method",
  },
];

export default async function ReportsPage() {
  const allowed = await hasPagePermission("reports.view");

  return (
    <div>
      <h1
        className="mb-6 text-[21px] uppercase"
        style={{ fontFamily: "var(--font-display)" }}
      >
        Reports
      </h1>
      {!allowed ? (
        <AccessDenied />
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {map(REPORT_LINKS, (link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-xl border border-[#E4E1DA] bg-white p-5 transition hover:border-[#1E3FBF]"
            >
              <div className="text-[14px] font-bold">{link.label}</div>
              <div className="mt-1 text-[12.5px] text-[#6B685F]">
                {link.description}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
