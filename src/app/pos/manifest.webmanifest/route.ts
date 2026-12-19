import { NextResponse, type NextRequest } from "next/server";
import { isDeviceKey } from "@/lib/pos-device";

// Installed-app manifest for the counter till. A route handler (not the manifest.ts
// convention) because Next only serves that convention at the app root.
export function GET(req: NextRequest) {
  // A registered device installs the app with its link inside, because an app
  // added to the iPad home screen starts with empty storage and no cookies.
  const k = req.nextUrl.searchParams.get("k");
  const start = k && isDeviceKey(k) ? `/pos?k=${encodeURIComponent(k)}` : "/pos";
  return NextResponse.json(
    {
      name: "3D Ninjaz POS",
      short_name: "Ninjaz POS",
      description: "Counter till for 3D Ninjaz",
      id: "/pos",
      start_url: start,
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
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": start === "/pos" ? "public, max-age=3600" : "private, no-store" } },
  );
}
