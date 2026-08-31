import { NextResponse } from "next/server";
import { map } from "lodash-es";
import { requireCustomer } from "@/lib/auth/customer-auth";
import { listLiveNewsBanners } from "@/lib/core/news";

export async function GET() {
  const { error } = await requireCustomer();
  if (error) return error;

  const banners = await listLiveNewsBanners();

  // Projected rather than returned whole: `internalNote` on a news banner is
  // staff-only, and a customer response is the wrong place to find that out.
  return NextResponse.json({
    news: map(banners, (banner) => ({
      id: banner.id.toString(),
      title: banner.title,
      body: banner.body,
      colorStyle: banner.colorStyle,
    })),
  });
}
