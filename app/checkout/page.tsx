import type { Metadata, Viewport } from "next";
import Checkout from "./Checkout";

export const metadata: Metadata = { title: "Checkout · Exreim demo store" };
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#cc0000",
};

export default function CheckoutPage() {
  return <Checkout />;
}
