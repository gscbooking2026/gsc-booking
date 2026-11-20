import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// Branch banners and Home banners load from the public Supabase Storage
// buckets `branches` and `banners`.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseHost = supabaseUrl ? new URL(supabaseUrl).hostname : null;

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: [
    "*.ngrok-free.app",
    "*.ngrok-free.dev",
    "*.ngrok.app",
    "*.ngrok.io",
  ],
  images: {
    remotePatterns: supabaseHost
      ? [
          {
            protocol: "https",
            hostname: supabaseHost,
            pathname: "/storage/v1/object/public/branches/**",
          },
          {
            protocol: "https",
            hostname: supabaseHost,
            pathname: "/storage/v1/object/public/banners/**",
          },
        ]
      : [],
  },
};

export default withSentryConfig(nextConfig, {
  org: "grand-sport-center",
  project: "gsc-booking",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // Uploads source maps so production stack traces stay readable. Set
  // SENTRY_AUTH_TOKEN on Vercel only — never commit it. Unset = no upload.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,
});
