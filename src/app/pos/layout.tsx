import type { Metadata, Viewport } from "next";
import "./pos.css";

export const metadata: Metadata = {
  title: "Ninjaz POS",
  applicationName: "Ninjaz POS",
  // The manifest link is added by the till itself (pos-app.tsx): a linked device
  // needs its own start address, and React would undo a change to a tag it owns.
  robots: { index: false, follow: false },
  // The till's address can carry its device token: never send it to another site.
  referrer: "no-referrer",
  formatDetection: { telephone: false },
  appleWebApp: { capable: true, title: "Ninjaz POS", statusBarStyle: "black-translucent" },
  icons: { icon: "/pos-icons/icon-192.png", apple: "/pos-icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0B1020",
};

export default function PosLayout({ children }: { children: React.ReactNode }) {
  return children;
}
