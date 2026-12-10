import type { Metadata } from "next";
import { Newsreader, Public_Sans } from "next/font/google";
import "./globals.css";

const ui = Public_Sans({ variable: "--font-ui", subsets: ["latin"] });
const reading = Newsreader({ variable: "--font-reading", subsets: ["latin"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "Cited — ask your documents",
  description: "Upload your documents and get answers you can check, with a citation for every claim.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${ui.variable} ${reading.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
