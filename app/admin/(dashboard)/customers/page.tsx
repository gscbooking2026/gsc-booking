import { CustomersClient } from "./customers-client";
import { hasPagePermission } from "@/lib/auth/admin-auth";
import { AccessDenied } from "../_components/access-denied";

export default async function CustomersPage() {
  const allowed = await hasPagePermission("customers.manage");

  return (
    <div>
      <h1 className="mb-6 text-[21px] uppercase" style={{ fontFamily: "var(--font-display)" }}>
        Customers
      </h1>
      {allowed ? <CustomersClient /> : <AccessDenied />}
    </div>
  );
}
