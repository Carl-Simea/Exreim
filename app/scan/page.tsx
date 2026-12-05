import type { Metadata, Viewport } from "next";
import Scan from "./Scan";

export const metadata: Metadata = { title: "Scan a receipt · Exreim" };
export const viewport: Viewport = { themeColor: "#050506", width: "device-width", initialScale: 1 };

export default function ScanPage() {
  return <Scan />;
}
