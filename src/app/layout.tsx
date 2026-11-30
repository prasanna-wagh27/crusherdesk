import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk, Noto_Sans_Devanagari } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const sans = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-sans-brand", display: "swap" });

// Hanken Grotesk has no Devanagari glyphs; Noto Sans Devanagari covers Marathi text.
const deva = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-deva",
  display: "swap",
});

const BASE = "/demo";

export const metadata: Metadata = {
  title: "CrusherDesk – Stone crusher management",
  description: "Trips, challans, royalty, udhari and cash for stone crusher plants. Interactive demo.",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  manifest: `${BASE}/manifest.webmanifest`,
  applicationName: "CrusherDesk",
  appleWebApp: { capable: true, title: "CrusherDesk", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: `${BASE}/icons/icon.svg`, type: "image/svg+xml" },
      { url: `${BASE}/icons/icon-192.png`, sizes: "192x192", type: "image/png" },
    ],
    apple: `${BASE}/icons/apple-touch-icon.png`,
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${sans.variable} ${deva.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
