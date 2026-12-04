import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";
// HSTS / upgrade-insecure-requests only when actually served over https (not `npm start` on localhost).
const isHttps = (process.env.APP_URL ?? "").startsWith("https://");

// Next.js injects small inline scripts for hydration, so script-src needs 'unsafe-inline'
// unless nonces are used (which would force every page to render dynamically). The
// remaining directives still block framing, plugins, foreign form targets and foreign
// API calls. Menu images may be hosted anywhere over https.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isHttps ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Guests never need the camera to order: the QR is scanned by the phone's own camera app.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  ...(!isHttps ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

// Cache Components / partial prefetching are intentionally off: every screen in
// this app (guest order tracking, kitchen queue, staff dashboards) shows live,
// per-request data, so there is no static shell worth prerendering.
const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  poweredByHeader: false,
  // Hide the Next.js dev badge (errors still pop up in development; never shown in production).
  devIndicators: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Guest QR links carry a secret token in the URL: never send it on as a Referer.
      { source: "/t/:token", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
};

export default nextConfig;
