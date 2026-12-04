import type { NextConfig } from "next";

// Cache Components / partial prefetching are intentionally off: every screen in
// this app (guest order tracking, kitchen queue, staff dashboards) shows live,
// per-request data, so there is no static shell worth prerendering.
const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
