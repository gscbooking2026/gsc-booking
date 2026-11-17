"use client";

import { useState } from "react";
import { map } from "lodash-es";
import useSWR from "swr";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { fetcher } from "@/lib/fetcher";
import { formatCurrency, formatSignedCurrency } from "@/lib/format";
import { useConfirmClose } from "../_components/confirm-close";
import { InternalNoteField } from "../_components/internal-note-field";
import { TextSkeleton } from "../_components/table-skeleton";
import {
  PAGE_SIZES,
  TablePagination,
  useTablePagination,
} from "../_components/table-pagination";

type LedgerEntry = {
  id: string;
  amount: string;
  balanceAfter: string;
  action: string;
  internalNote: string | null;
  createdAt: string;
  /** The booking this row belongs to (getCustomerLedger), if any. */
  bookingNo: string | null;
};

type Ledger = {
  customer: {
    id: string;
    name: string;
    creditBalance: string;
    _count: { bookings: number };
  };
  entries: LedgerEntry[];
};

type AdjustmentType = { id: string; name: string };

export function LedgerDialog({
  customerId,
  onOpenChange,
  onAdjusted,
}: {
  customerId: string | null;
  onOpenChange: (open: boolean) => void;
  onAdjusted: () => void;
}) {
  const { data, isLoading, mutate } = useSWR<Ledger>(
    customerId ? `/api/admin/customers/${customerId}/ledger` : null,
    fetcher,
    { onError: () => toast.error("Failed to load ledger.") },
  );
  const { data: typeData, isLoading: typesLoading } = useSWR<{
    creditAdjustmentTypes: AdjustmentType[];
  }>("/api/admin/credit-adjustment-types", fetcher);
  const adjustmentTypes = typeData?.creditAdjustmentTypes ?? [];

  const [adjustmentTypeId, setAdjustmentTypeId] = useState("");
  const [amount, setAmount] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [saving, setSaving] = useState(false);
  const closeGuard = useConfirmClose(() => onOpenChange(false));
  // The dialog is short, so the history pages ten at a time rather than the
  // table default of twenty-five.
  const entries = data?.entries ?? [];
  const pagination = useTablePagination(entries, PAGE_SIZES[0]);

  // Signed input: "+10" adds credits, "-10" deducts. A bare number adds.
  const signedAmount = /^[+-]?\d*\.?\d+$/.test(amount.trim())
    ? Number(amount)
    : NaN;
  const canApply =
    !!adjustmentTypeId && Number.isFinite(signedAmount) && signedAmount !== 0;

  async function handleApply() {
    if (!customerId || !canApply) return;
    setSaving(true);
    const res = await fetch(`/api/admin/customers/${customerId}/adjust`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        adjustmentTypeId,
        amount: signedAmount,
        internalNote: internalNote.trim() || null,
      }),
    });
    setSaving(false);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to adjust credit.");
      return;
    }

    toast.success("Credit adjusted.");
    pagination.goTo(1);
    setAmount("");
    setAdjustmentTypeId("");
    setInternalNote("");
    mutate();
    onAdjusted();
  }

  return (
    <Dialog open={!!customerId} onOpenChange={closeGuard.handleOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader className="gap-1 pr-8">
          <DialogTitle className="text-[15px]">
            {data ? data.customer.name : <TextSkeleton className="h-4 w-40" />}
          </DialogTitle>
          <DialogDescription className="text-[12.5px]">
            {data ? (
              `${data.customer._count.bookings} total booking${data.customer._count.bookings === 1 ? "" : "s"}`
            ) : (
              <TextSkeleton className="h-3 w-28" />
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-[#E4E1DA] bg-[#F5F6F8] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">
              Current Balance
            </div>
            <div
              className="mt-1 text-[28px]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {data ? (
                formatCurrency(data.customer.creditBalance)
              ) : (
                <Skeleton className="h-7 w-24" />
              )}
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-[#E4E1DA] p-4">
            <div className="text-[13px] font-bold">Adjust Credits</div>
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="+10 to add, -10 to deduct"
              className={
                signedAmount > 0
                  ? "text-[#2E6B4F]"
                  : signedAmount < 0
                    ? "text-[#C0392B]"
                    : undefined
              }
            />
            <Select
              value={adjustmentTypeId}
              onValueChange={(v) => v && setAdjustmentTypeId(v)}
              items={Object.fromEntries(
                map(adjustmentTypes, (t) => [t.id, t.name]),
              )}
            >
              <SelectTrigger className="w-full" disabled={typesLoading}>
                <SelectValue
                  placeholder={typesLoading ? "Loading reasons…" : "Reason"}
                />
              </SelectTrigger>
              <SelectContent>
                {map(adjustmentTypes, (t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <InternalNoteField
              id="credit-adjust-internal-note"
              value={internalNote}
              onChange={setInternalNote}
            />
            <Button
              onClick={handleApply}
              disabled={saving || isLoading || !canApply}
              className="w-full"
              variant="gradient"
            >
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8A8598]">
              History
            </span>
            <span className="h-px flex-1 bg-[#E4E1DA]" />
          </div>
          <div className="max-h-[40vh] space-y-1.5 overflow-y-auto">
            {isLoading
              ? map([0, 1, 2], (i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between rounded-lg border border-[#E4E1DA] px-3 py-2"
                  >
                    <div className="space-y-1.5">
                      <Skeleton className="h-3.5 w-32" />
                      <Skeleton className="h-2.5 w-24" />
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <Skeleton className="h-3.5 w-12" />
                      <Skeleton className="h-2.5 w-20" />
                    </div>
                  </div>
                ))
              : null}
            {map(pagination.rows, (e) => (
              <div
                key={e.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-[#E4E1DA] px-3 py-2"
              >
                <div>
                  <div className="text-[13px] font-semibold">{e.action}</div>
                  <div className="text-[11px] text-[#8A8598]">
                    {e.bookingNo ? (
                      <>
                        <span className="font-semibold text-brand-blue">
                          {e.bookingNo}
                        </span>
                        {" · "}
                      </>
                    ) : null}
                    {new Date(e.createdAt).toLocaleString()}
                  </div>
                  {e.internalNote ? (
                    <p className="mt-1 whitespace-pre-wrap text-[11.5px] text-[#6B6678]">
                      {e.internalNote}
                    </p>
                  ) : null}
                </div>
                <div className="text-right">
                  <div
                    className={`text-[13px] font-bold ${Number(e.amount) < 0 ? "text-[#C0392B]" : "text-[#2E6B4F]"}`}
                  >
                    {formatSignedCurrency(e.amount)}
                  </div>
                  <div className="text-[11px] text-[#8A8598]">
                    Balance: {formatCurrency(e.balanceAfter)}
                  </div>
                </div>
              </div>
            ))}
            {data && data.entries.length === 0 ? (
              <p className="py-6 text-center text-[12px] text-[#8A8598]">
                No ledger activity yet.
              </p>
            ) : null}
          </div>
          <TablePagination pagination={pagination} label="entries" />
        </div>

        {closeGuard.confirmDialog}
      </DialogContent>
    </Dialog>
  );
}
