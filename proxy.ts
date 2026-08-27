import { NextRequest, NextResponse } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

/**
 * Only /admin/* (the staff dashboard) and /api/admin/* require a Supabase
 * session. Everything else — the root app and eventually the customer-facing
 * booking flow — is public and never touches Supabase Auth here.
 */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const isAdminPage = pathname.startsWith("/admin");
  const isAdminApi = pathname.startsWith("/api/admin");
  const isPublicAdminRoute = pathname === "/admin/login";

  if (!isAdminPage && !isAdminApi) {
    return NextResponse.next();
  }
  if (isPublicAdminRoute) {
    return NextResponse.next();
  }

  const { response, claims } = await updateSession(req);

  if (!claims) {
    if (isAdminApi) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/admin/login", req.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
