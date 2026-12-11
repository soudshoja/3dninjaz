import { NextResponse } from "next/server";

// Installed-app manifest for the counter till. A route handler (not the manifest.ts
// convention) because Next only serves that convention at the app root.
export function GET() {
  return NextResponse.json(
    {
      name: "3D Ninjaz POS",
      short_name: "Ninjaz POS",
      description: "Counter till for 3D Ninjaz",
      id: "/pos",
      start_url: "/pos",
      scope: "/pos",
      display: "standalone",
      orientation: "any",
      background_color: "#0B1020",
      theme_color: "#0B1020",
      icons: [
        { src: "/pos-icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/pos-icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } },
  );
}
