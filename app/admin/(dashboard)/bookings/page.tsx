import { BookingsClient } from "./bookings-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../_components/access-denied";

export default async function BookingsPage() {
  const allowed = await hasPagePermission("bookings.manage");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Bookings
      </h1>
      {allowed ? <BookingsClient /> : <AccessDenied />}
    </div>
  );
}
