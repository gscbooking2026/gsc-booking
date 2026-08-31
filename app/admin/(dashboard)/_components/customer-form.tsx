"use client";

import { map } from "lodash-es";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DatePicker } from "@/components/ui/date-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CUSTOMER_GENDERS, CUSTOMER_STATUSES } from "@/lib/core/customers";
import { formatEnum } from "@/lib/format";

export const GENDER_LABELS: Record<string, string> = { male: "Male", female: "Female", other: "Other" };

/** Base UI's Select has no "empty" value, so "not set" needs a sentinel of its
 *  own; customerFormPayload turns it back into the null the API expects. */
export const NO_GENDER = "__none__";

export type CustomerFormValues = {
  name: string;
  telegramId: string;
  phone: string;
  email: string;
  dateOfBirth: string;
  gender: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  internalNote: string;
  status: (typeof CUSTOMER_STATUSES)[number];
};

export const EMPTY_CUSTOMER_FORM: CustomerFormValues = {
  name: "",
  telegramId: "",
  phone: "",
  email: "",
  dateOfBirth: "",
  gender: NO_GENDER,
  address: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  internalNote: "",
  status: "active",
};

type CustomerRecord = {
  name: string;
  telegramId: string | null;
  phone: string | null;
  email: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  internalNote: string | null;
  status: (typeof CUSTOMER_STATUSES)[number];
};

/** Fills the form from an existing customer — every nullable column becomes the
 *  empty string the inputs are controlled by. */
export function customerFormValues(c: CustomerRecord): CustomerFormValues {
  return {
    name: c.name,
    telegramId: c.telegramId ?? "",
    phone: c.phone ?? "",
    email: c.email ?? "",
    dateOfBirth: c.dateOfBirth ? c.dateOfBirth.slice(0, 10) : "",
    gender: c.gender ?? NO_GENDER,
    address: c.address ?? "",
    emergencyContactName: c.emergencyContactName ?? "",
    emergencyContactPhone: c.emergencyContactPhone ?? "",
    internalNote: c.internalNote ?? "",
    status: c.status,
  };
}

export function customerFormPayload(form: CustomerFormValues) {
  return { ...form, gender: form.gender === NO_GENDER ? null : form.gender };
}

export function isCustomerFormValid(form: CustomerFormValues) {
  return form.name.trim() !== "";
}

/**
 * The customer profile fields, shared by the Customers manage page and the
 * walk-in drawer's inline "New Customer" dialog — the two surfaces that create a
 * customer, which ARCHITECTURE.md requires collect the same profile rather than
 * one of them quietly capturing less.
 *
 * `idPrefix` keeps label/input ids unique, since the walk-in drawer is mounted
 * app-wide and can sit on the page alongside the manage page's own copy.
 */
export function CustomerFormFields({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: CustomerFormValues;
  onChange: (next: CustomerFormValues) => void;
}) {
  const set = (patch: Partial<CustomerFormValues>) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-name`} required>Name</Label>
        <Input
          id={`${idPrefix}-name`}
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-phone`}>Phone</Label>
          <Input
            id={`${idPrefix}-phone`}
            inputMode="tel"
            value={value.phone}
            onChange={(e) => set({ phone: e.target.value })}
            placeholder="012 345 678"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-telegram`}>Telegram ID</Label>
          <Input
            id={`${idPrefix}-telegram`}
            value={value.telegramId}
            onChange={(e) => set({ telegramId: e.target.value })}
            placeholder="Optional"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-email`}>Email</Label>
        <Input
          id={`${idPrefix}-email`}
          type="email"
          value={value.email}
          onChange={(e) => set({ email: e.target.value })}
          placeholder="Optional"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-dob`}>Date of Birth</Label>
          <DatePicker
            value={value.dateOfBirth}
            onChange={(dateOfBirth) => set({ dateOfBirth })}
            className="w-full"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Gender</Label>
          <Select
            value={value.gender}
            onValueChange={(v) => v && set({ gender: v })}
            items={{ [NO_GENDER]: "Not set", ...GENDER_LABELS }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_GENDER}>Not set</SelectItem>
              {map(CUSTOMER_GENDERS, (g) => (
                <SelectItem key={g} value={g}>
                  {GENDER_LABELS[g]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-address`}>Address</Label>
        <Textarea
          id={`${idPrefix}-address`}
          value={value.address}
          onChange={(e) => set({ address: e.target.value })}
          rows={2}
          placeholder="Optional"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-ec-name`}>Emergency Contact</Label>
          <Input
            id={`${idPrefix}-ec-name`}
            value={value.emergencyContactName}
            onChange={(e) => set({ emergencyContactName: e.target.value })}
            placeholder="Name"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-ec-phone`}>Emergency Phone</Label>
          <Input
            id={`${idPrefix}-ec-phone`}
            inputMode="tel"
            value={value.emergencyContactPhone}
            onChange={(e) => set({ emergencyContactPhone: e.target.value })}
            placeholder="Number to call"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label>Status</Label>
        <Select
          value={value.status}
          onValueChange={(v) => v && set({ status: v as (typeof CUSTOMER_STATUSES)[number] })}
          items={{ active: "Active", inactive: "Inactive", blocked: "Blocked" }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {map(CUSTOMER_STATUSES, (s) => (
              <SelectItem key={s} value={s}>
                {formatEnum(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11.5px] text-[#8A8598]">
          Blocked customers stay in the records but shouldn&apos;t be given new bookings.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-note`}>Internal Note</Label>
        <Textarea
          id={`${idPrefix}-note`}
          value={value.internalNote}
          onChange={(e) => set({ internalNote: e.target.value })}
          rows={2}
          placeholder="Staff-only, never shown to the customer"
        />
      </div>
    </div>
  );
}
