import { CustomerBookingsReportClient } from "./customer-bookings-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../../_components/access-denied";

export default async function CustomerBookingsReportPage() {
  const allowed = await hasPagePermission("reports.view");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Customer Booking Report
      </h1>
      {allowed ? <CustomerBookingsReportClient /> : <AccessDenied />}
    </div>
  );
}
