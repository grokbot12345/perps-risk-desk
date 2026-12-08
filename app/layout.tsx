import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Perps Risk Desk",
  description:
    "Paper-only risk terminal for Solana perpetuals. Live public funding, basis, and open interest. No wallet. Not financial advice.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
