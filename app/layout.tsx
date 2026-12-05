import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Exreim",
  description: "Exreim spots your work expenses and pays you back in seconds",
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
