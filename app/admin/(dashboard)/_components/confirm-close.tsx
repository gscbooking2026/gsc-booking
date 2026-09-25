"use client";

import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Guards a drawer or modal against an accidental close. The X, the backdrop and
 * Esc all funnel through the host's `onOpenChange`, so intercepting it there is
 * enough to cover every way out; saving calls `close()` directly and skips the
 * prompt.
 *
 * Render `confirmDialog` inside the sheet/dialog content so Base UI treats it as
 * a nested dialog — a sibling would sit behind the open modal's focus trap.
 */
export function useConfirmClose(close: () => void, options?: { title?: string; description?: string }) {
  const [asking, setAsking] = useState(false);

  return {
    /** Pass straight to the Sheet/Dialog root's `onOpenChange`. */
    handleOpenChange: (open: boolean) => {
      if (!open) setAsking(true);
    },
    /** Opens the prompt from a button rather than a close — e.g. the Edit
     *  Booking drawer's Discard. `close` still runs only on confirm. */
    ask: () => setAsking(true),
    confirmDialog: (
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent nested>
          <AlertDialogHeader>
            <AlertDialogTitle>{options?.title ?? "Discard changes?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {options?.description ?? "Anything you've typed here won't be saved."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              // Solid red rather than the variant's tint: this is the final,
              // irreversible confirm, so it should read as the loud action.
              className="bg-destructive text-white hover:bg-destructive/90 dark:bg-destructive dark:hover:bg-destructive/90"
              onClick={() => {
                setAsking(false);
                close();
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}
