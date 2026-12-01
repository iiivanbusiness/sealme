import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Uploaded contracts (templates/upload) arrive through a server action.
  // 1 MB, the default, turned away many ordinary PDFs. Vercel caps a request
  // body at 4.5 MB anyway, and the upload form stops files over 4 MB.
  experimental: {
    serverActions: { bodySizeLimit: "4.5mb" },
    // No staleTimes on purpose: keeping dynamic pages in the client router
    // for a while made a link back to a page seen seconds ago instant, but
    // several flows count on a navigation reading fresh data (pushing to the
    // same deal after starting another call, after sending a contract), and
    // those showed the stale page. loading.tsx gives the instant feel instead.
  },
  // The PDF font (src/lib/pdf-fonts.ts) is read from disk by path, which
  // the build can't trace on its own. Every route: a contract PDF is also
  // built for DocuSign from server actions and API routes all over the app.
  outputFileTracingIncludes: {
    "/**": ["src/lib/fonts/*.ttf"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          // Microphone for SealMe itself only: voice corrections and the voice
          // FAQ record in the browser. microphone=() blocked them.
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
