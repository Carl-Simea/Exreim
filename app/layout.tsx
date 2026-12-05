import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Instant Reimbursement Agent",
  description: "AI that spots your work expenses and pays you back instantly",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
