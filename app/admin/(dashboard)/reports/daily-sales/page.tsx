import { DailySalesReportClient } from "./daily-sales-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { listReportBranches } from "@/lib/core/daily-sales";
import { AccessDenied } from "../../_components/access-denied";

export default async function DailySalesReportPage() {
  const allowed = await hasPagePermission("reports.view");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase print:hidden" style={{ fontFamily: "var(--font-display)" }}>
        Daily Sales Report
      </h1>
      {allowed ? <DailySalesReportClient branches={await listReportBranches()} /> : <AccessDenied />}
    </div>
  );
}
