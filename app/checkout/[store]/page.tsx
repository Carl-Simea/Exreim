import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { whatsappConfig } from "@/lib/notify/sms";
import { encodeQR, qrPath } from "@/app/qr/qr";
import { storeBySlug, STORES } from "@/app/demo/_lib/stores";
import Checkout, { type WhatsApp } from "../Checkout";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ store: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = storeBySlug((await params).store);
  return { title: s ? `Checkout · ${s.name} · Exreim demo` : "Checkout · Exreim demo" };
}

export async function generateViewport({ params }: Props): Promise<Viewport> {
  const s = storeBySlug((await params).store);
  return { width: "device-width", initialScale: 1, maximumScale: 1, themeColor: s?.color ?? STORES[0].color };
}

/** WhatsApp sandbox join link + QR. Null (toggle hidden) unless TWILIO_WHATSAPP_FROM and TWILIO_SANDBOX_CODE are set. */
function whatsapp(): WhatsApp | null {
  const w = whatsappConfig();
  if (!w.ready) return null;
  const m = encodeQR(w.joinUrl);
  return { joinUrl: w.joinUrl, number: w.from, code: w.code, qr: { d: qrPath(m), size: m.length + 8 } };
}

export default async function StoreCheckoutPage({ params }: Props) {
  const store = storeBySlug((await params).store);
  if (!store) notFound();
  return <Checkout store={store} whatsapp={whatsapp()} />;
}
