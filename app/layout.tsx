import type { Metadata } from "next";
import { Anton, Fraunces, Inter, Kantumruy_Pro } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import "./globals.css";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const anton = Anton({
  variable: "--font-display",
  weight: "400",
  subsets: ["latin"],
});

const kantumruyPro = Kantumruy_Pro({
  variable: "--font-khmer",
  subsets: ["khmer", "latin"],
});

// Editorial/promo register only — News and promotional banners, never
// transactional UI (docs/DESIGN.md → Typography).
const fraunces = Fraunces({
  variable: "--font-editorial",
  style: ["italic"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "The Grand Sports Center",
  description: "Book courts and manage operations at The Grand Sports Center",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${anton.variable} ${kantumruyPro.variable} ${fraunces.variable} h-full antialiased`}
      // Telegram's WebApp SDK loads before hydration on the customer routes and
      // writes --tg-viewport-height onto <html>, so the server's markup can
      // never match. Suppression applies to this element's own attributes only.
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster />
      </body>
    </html>
  );
}
