import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { encodeQR, qrPath } from "../qr/qr";
import { DINNER_SIZE } from "./_lib/dinner";
import { latestEvents, paidStats } from "./_lib/events";
import { STORES } from "./_lib/stores";
import { getActivePolicy } from "@/lib/policy/store";
import Stage from "./Stage";
import { isDemo } from "@/lib/payout/demo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live demo · Exreim" };
export const viewport: Viewport = { themeColor: "#050506" };

async function appUrl(): Promise<string> {
  const env = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (env) return env.startsWith("http") ? env : `https://${env}`;
  // on Vercel, always the production domain (a preview's QR would send judges to the preview)
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prod) return `https://${prod.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? process.env.VERCEL_URL ?? ""}`;
}

export default async function DemoPage() {
  const base = await appUrl();
  const qrs = STORES.map((s) => {
    const url = `${base}/checkout/${s.slug}`;
    const m = encodeQR(url);
    return { slug: s.slug, name: s.name, hint: s.hint, color: s.color, url, path: qrPath(m), size: m.length + 8 };
  });
  // the policy holds weekend charges: on a weekend demo that holds everything, so say so loudly
  const policy = await getActivePolicy();
  const dow = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/New_York" }).format(new Date());
  const warning = (dow === "Sat" || dow === "Sun") && policy.rules.weekend !== "allow" && !isDemo() ? "It's the weekend and the policy holds weekend charges. Remove the weekend line on /policy before the demo." : null;
  const [initial, stats] = await Promise.all([latestEvents(6), paidStats()]);
  return <Stage qrs={qrs} initial={initial.map(({ phone: _p, ...e }) => e)} initialStats={stats} now={Date.now()} dinnerSize={DINNER_SIZE} warning={warning} />;
}
