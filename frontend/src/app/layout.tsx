import type { Metadata, Viewport } from "next";
import { Golos_Text, JetBrains_Mono, PT_Sans_Narrow } from "next/font/google";
import Toaster from "@/components/Toaster";
import "./globals.css";

const golos = Golos_Text({ subsets: ["latin", "cyrillic"], variable: "--font-golos", display: "swap" });
const ptNarrow = PT_Sans_Narrow({
  subsets: ["latin", "cyrillic"],
  weight: ["400", "700"],
  variable: "--font-pt-narrow",
  display: "swap",
});
const jbMono = JetBrains_Mono({ subsets: ["latin", "cyrillic"], variable: "--font-jbmono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://example.org"),
  applicationName: "nf3 учёт",
  title: { default: "nf3 учёт", template: "%s — nf3 учёт" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#141618", colorScheme: "dark" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" className={`${golos.variable} ${ptNarrow.variable} ${jbMono.variable}`}>
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
