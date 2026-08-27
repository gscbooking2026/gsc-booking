import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import { forEach } from "lodash-es";

/** Refreshes the Supabase Auth session cookie on every request. Called from proxy.ts. */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          forEach(cookiesToSet, ({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          forEach(cookiesToSet, ({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // Never trust getSession() in server code — getClaims() verifies the JWT.
  const { data } = await supabase.auth.getClaims();

  return { response, claims: data?.claims ?? null };
}
