import type { Metadata, Viewport } from "next";
import { Amplitude } from "./_components/amplitude";
import { BottomNav } from "./_components/bottom-nav";
import { TelegramProvider } from "./_components/telegram-provider";
import { LanguageProvider } from "./_i18n/provider";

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
    <TelegramProvider>
      <Amplitude />
      {/* Inside TelegramProvider: it reads Telegram's language_code. */}
      <LanguageProvider>
        <div className="mx-auto flex min-h-screen w-full max-w-[500px] flex-col bg-[#F1EFEA]">
          <main className="flex-1">{children}</main>
          <BottomNav />
        </div>
      </LanguageProvider>
    </TelegramProvider>
  );
}
