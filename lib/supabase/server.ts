import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { forEach } from "lodash-es";

/** Bound to the current request's cookies. Use in Server Components and Route Handlers. */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            forEach(cookiesToSet, ({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Called from a Server Component render — cookies are refreshed by proxy.ts instead.
          }
        },
      },
    },
  );
}
