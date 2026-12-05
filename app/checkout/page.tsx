import type { Metadata, Viewport } from "next";
import { whatsappConfig } from "@/lib/notify/sms";
import { encodeQR, qrPath } from "@/app/qr/qr";
import Checkout, { type WhatsApp } from "./Checkout";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Checkout · Exreim demo store" };
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#cc0000",
};

/** Twilio WhatsApp sandbox join link (TWILIO_WHATSAPP_FROM + TWILIO_SANDBOX_CODE), with a QR for laptop screens. */
function whatsapp(): WhatsApp | null {
  const w = whatsappConfig();
  if (!w.ready) return null;
  const m = encodeQR(w.joinUrl);
  return { joinUrl: w.joinUrl, number: w.from, code: w.code, qr: { d: qrPath(m), size: m.length + 8 } };
}

export default function CheckoutPage() {
  return <Checkout whatsapp={whatsapp()} />;
}
