import { CouponsClient } from "./coupons-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../_components/access-denied";

export default async function CouponsPage() {
  const allowed = await hasPagePermission("coupons.manage");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Coupons
      </h1>
      {allowed ? <CouponsClient /> : <AccessDenied />}
    </div>
  );
}
