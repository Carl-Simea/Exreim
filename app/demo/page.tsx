import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { encodeQR, qrPath } from "../qr/qr";
import { DINNER_SIZE } from "./_lib/dinner";
import { latestEvents } from "./_lib/events";
import { getActivePolicy } from "@/lib/policy/store";
import Stage from "./Stage";
import { isDemo } from "@/lib/payout/demo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live demo · Exreim" };
export const viewport: Viewport = { themeColor: "#050506" };

async function appUrl(): Promise<string> {
  const env = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (env) return env.startsWith("http") ? env : `https://${env}`;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? process.env.VERCEL_URL ?? ""}`;
}

export default async function DemoPage() {
  const url = `${await appUrl()}/checkout`;
  const m = encodeQR(url);
  // the policy holds weekend charges: on a weekend demo that holds everything, so say so loudly
  const policy = await getActivePolicy();
  const dow = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/New_York" }).format(new Date());
  const warning = (dow === "Sat" || dow === "Sun") && policy.rules.weekend !== "allow" && !isDemo() ? "It's the weekend and the policy holds weekend charges. Remove the weekend line on /policy before the demo." : null;
  return <Stage qr={{ path: qrPath(m), size: m.length + 8, url }} initial={await latestEvents(6)} now={Date.now()} dinnerSize={DINNER_SIZE} warning={warning} />;
}
