import { Suspense } from "react";
import { BookClient } from "./book-client";

export default function BookPage() {
  return (
    <Suspense>
      <BookClient />
    </Suspense>
  );
}
