"use client";

import { useRouter } from "next/navigation";
import useSWR from "swr";
import { ScreenHeader } from "../_components/screen-header";
import { LoadingSpinner } from "../_components/loading-spinner";
import { useI18n } from "../_i18n/provider";
import { customerFetcher } from "../_lib/api";
import type { CustomerProfile } from "../_lib/types";

export function MeClient() {
  const router = useRouter();
  const { data: me } = useSWR<{ customer: CustomerProfile }>(
    "/api/customer/me",
    customerFetcher,
  );
  const { t, heading } = useI18n();

  if (!me) return <LoadingSpinner />;
  const { customer } = me;

  return (
    <div>
      <ScreenHeader onBack={() => router.push("/")} heading={heading("profile.title")} />

      <div className="px-5">
        <div className="card-shadow rounded-2xl border border-[#E1DDD3] bg-white p-4">
          <ProfileRow label={t("profile.name")} value={customer.name} />
          <div className="my-3 h-px bg-[#E1DDD3]" />
          <ProfileRow
            label={t("profile.telegramId")}
            value={customer.telegramId ?? t("profile.notLinked")}
          />
        </div>
      </div>
    </div>
  );
}

function ProfileRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase tracking-wide text-[#8A8598]">
        {label}
      </p>
      <p className="mt-1 text-[15px] font-bold text-[#16151F]">{value}</p>
    </div>
  );
}
