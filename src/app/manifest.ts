import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SealMe",
    short_name: "SealMe",
    description: "Turn sales calls into signed contracts.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f2fa",
    theme_color: "#f4f2fa",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
