import { CustomerCreditReportClient } from "./customer-credit-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";

export default async function CustomerCreditReportPage() {
  const allowed = await hasPagePermission("reports.view");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Customer Credit Report
      </h1>
      {allowed ? <CustomerCreditReportClient /> : <AccessDenied />}
    </div>
  );
}
