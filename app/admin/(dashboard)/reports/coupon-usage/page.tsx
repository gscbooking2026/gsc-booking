import { CouponUsageReportClient } from "./coupon-usage-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";

export default async function CouponUsageReportPage() {
  const allowed = await hasPagePermission("reports.view");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Coupon Usage Report
      </h1>
      {allowed ? <CouponUsageReportClient /> : <AccessDenied />}
    </div>
  );
}
