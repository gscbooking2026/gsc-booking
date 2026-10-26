import { PanelsClient } from "./panels-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../_components/access-denied";

export default async function PanelsPage() {
  const allowed = await hasPagePermission("settings.manage");

  return (
    <div>
      <h1 className="text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Live Panels
      </h1>
      <p className="mt-1 mb-6 text-[13px] text-[#6B685F]">
        Each panel is one display. Open a panel to choose its courts and their order. Bookings are never changed.
      </p>
      {allowed ? <PanelsClient /> : <AccessDenied />}
    </div>
  );
}
