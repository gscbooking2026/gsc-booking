"use client";

import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * Staff-only note, last field of every manage form. Every record ends up with
 * something a customer must never read — "owner's brother, comps him",
 * "flaky net, book last" — and before this it went into whatever description
 * field was to hand, which the customer app does show.
 */
export function InternalNoteField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Internal Note</Label>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        placeholder="Staff-only, never shown to the customer"
      />
    </div>
  );
}
