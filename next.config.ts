import type { NextConfig } from "next";

/** Sent with every page and file: they tell browsers to refuse common attacks. */
const SECURITY_HEADERS = [
  // never inside another site's frame (stops click-jacking); no plugins; <base> can't be hijacked
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // HTTPS only, for a year
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // the microphone is for survey answers and question explanations; nothing else is allowed
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Loaded by Node directly (not bundled): the PDF reader ships its own worker and module tricks.
  serverExternalPackages: ["unpdf"],
  experimental: {
    // Deliveries and message attachments: up to 5 files of 10 MB each.
    serverActions: { bodySizeLimit: "52mb" },
  },
  // HeyCatch short links: /a to /z and /0 to /9 open the home page tagged with the link they came from
  async redirects() {
    return [{ source: "/:l([a-z0-9])", destination: "/?utm_source=heycatch&utm_campaign=:l", permanent: false }];
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // a Paper X-ray shows its own PDF beside the quotes: framed by our own pages only
      { source: "/api/xray/:id", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" }, { key: "X-Frame-Options", value: "SAMEORIGIN" }] },
      { source: "/videos/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
      // blog graphics, fetched by the WordPress admin to put them in its media library
      { source: "/blog-assets/:file*", headers: [{ key: "Access-Control-Allow-Origin", value: "https://thetruescholars.com" }, { key: "Cache-Control", value: "public, max-age=86400" }] },
    ];
  },
};

export default nextConfig;
