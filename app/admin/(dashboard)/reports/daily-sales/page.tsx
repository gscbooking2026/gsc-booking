// Daily Sales hidden while the report is unfinished (2026-11-21): the URL
// 404s and the Reports card is commented out. To bring it back, restore the
// commented imports and body below and the card in ../page.tsx.
import { notFound } from "next/navigation";
// import { DailySalesReportClient } from "./daily-sales-client";
// import { hasPagePermission } from "@/lib/auth/admin-auth";
// import { listReportBranches } from "@/lib/core/daily-sales";
// import { AccessDenied } from "../../_components/access-denied";

export default async function DailySalesReportPage() {
  notFound();

  // const allowed = await hasPagePermission("reports.view");
  //
  // return (
  //   <div>
  //     <h1 className="mb-6 text-[21px] uppercase print:hidden" style={{ fontFamily: "var(--font-display)" }}>
  //       Daily Sales Report
  //     </h1>
  //     {allowed ? <DailySalesReportClient branches={await listReportBranches()} /> : <AccessDenied />}
  //   </div>
  // );
}
