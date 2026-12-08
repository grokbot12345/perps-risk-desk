import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://perps-risk-desk.vercel.app"),
  title: "Perps Risk Desk",
  description:
    "Paper-only risk terminal for Solana perpetuals. Live public funding, basis, and open interest. No wallet. Not financial advice.",
  openGraph: {
    title: "Perps Risk Desk",
    description:
      "Check how risky a Solana perp trade is before you make it — paper money only. Liquidation, funding cost, and your risk rules.",
    url: "https://perps-risk-desk.vercel.app",
    siteName: "Perps Risk Desk",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Perps Risk Desk",
    description: "Check how risky a Solana perp trade is before you make it — paper money only.",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
