import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import type { CSSProperties } from "react";
import { BRAND } from "@/lib/brand";
import { normalizeAppearance, themeVars } from "@/lib/theme";
import { loadConfig } from "@/server/config";
import "./globals.css";

const plexSans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], weight: ["300", "400", "500", "600"] });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400"] });

export const metadata: Metadata = {
  title: { default: BRAND.name, template: `%s, ${BRAND.name}` },
  description: `${BRAND.tagline}, ${BRAND.descriptor}.`,
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { themeColor: "#0b0b0c", colorScheme: "dark", viewportFit: "cover" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The accent is painted by the server, so the first frame already has the right color.
  const look = normalizeAppearance((await loadConfig()).prefs.appearance);
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable}`} style={themeVars(look) as CSSProperties} data-beam={look.beam} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
