import { createBrowserClient } from "@supabase/ssr";

/** For use in Client Components — e.g. the login form calling signInWithPassword. */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
