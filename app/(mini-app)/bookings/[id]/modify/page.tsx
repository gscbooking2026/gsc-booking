import { Suspense } from "react";
import { ModifyClient } from "./modify-client";

export default function ModifyBookingPage() {
  return (
    <Suspense>
      <ModifyClient />
    </Suspense>
  );
}
