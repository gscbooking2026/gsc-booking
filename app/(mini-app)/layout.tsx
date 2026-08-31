import Script from "next/script";
import type { Metadata, Viewport } from "next";
import { BottomNav } from "./_components/bottom-nav";
import { TelegramBootstrap } from "./_components/telegram-bootstrap";

export const metadata: Metadata = {
  title: "Book a Court — Grand Sports Center",
  description: "Book and manage your court sessions",
};

/** The webview is mobile-only (~360-430px) and must not zoom, so the Mini App
 *  overrides the root viewport rather than inheriting the dashboard's. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

/**
 * `(mini-app)` is a route group: it keeps the whole customer surface in one
 * folder without putting `/mini-app` in any URL. The Mini App is the root of
 * the site — `/`, `/book`, `/bookings` — with `/admin` reserved for staff.
 */
export default function CustomerLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[430px] flex-col bg-[#F5F6F8]">
      {/* Telegram's SDK is served from their CDN and has to load before the
          screens read initData — beforeInteractive keeps it ahead of hydration. */}
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
      <TelegramBootstrap />
      <main className="flex-1 pb-4">{children}</main>
      <BottomNav />
    </div>
  );
}
