import type { Metadata } from "next";
import { headers } from "next/headers";
import { encodeQR, qrPath } from "./qr";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Scan to try · Exreim" };

/** Public URL of the app: NEXT_PUBLIC_APP_URL, else the host this request came in on (Vercel previews). */
async function appUrl(): Promise<string> {
  const env = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "");
  if (env) return env.startsWith("http") ? env : `https://${env}`;
  // on Vercel, always the production domain (a preview's QR would send judges to the preview)
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prod) return `https://${prod.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? process.env.VERCEL_URL ?? "";
  const proto = h.get("x-forwarded-proto") ?? "https";
  return `${proto}://${host}`;
}

export default async function QrPage() {
  const url = `${await appUrl()}/checkout`;
  const matrix = encodeQR(url);
  const size = matrix.length + 8;
  const pretty = url.replace(/^https?:\/\//, "");
  return (
    <main className="grid min-h-dvh place-items-center px-5 py-12">
      <div className="w-full max-w-[440px] text-center">
        <p className="text-[12px] font-medium uppercase tracking-[0.16em] text-emerald-400/90">Live demo</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">Buy something. Get paid back.</h1>
        <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-zinc-400">
          Scan with your phone camera, buy something at one of our demo stores, and watch the reimbursement land in seconds.
        </p>
        <div className="mx-auto mt-8 w-full max-w-[360px] rounded-[28px] bg-white p-5 shadow-2xl shadow-emerald-500/10 ring-1 ring-white/10">
          <svg viewBox={`0 0 ${size} ${size}`} className="block h-auto w-full" shapeRendering="crispEdges" role="img" aria-label={`QR code for ${pretty}`}>
            <rect width={size} height={size} fill="#fff" />
            <path d={qrPath(matrix)} fill="#09090b" />
          </svg>
        </div>
        <a href={url} className="mt-5 inline-block break-all font-mono text-[13px] text-zinc-400 underline decoration-zinc-700 underline-offset-4 hover:text-zinc-200">
          {pretty}
        </a>
        <ol className="mx-auto mt-8 grid max-w-sm grid-cols-3 gap-3 text-left text-[12px] text-zinc-500">
          {["Scan the code", "Buy with your phone number", "Get a text, get paid"].map((s, i) => (
            <li key={s} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.06]">
              <span className="block font-mono text-[11px] text-emerald-400/90">0{i + 1}</span>
              <span className="mt-1 block leading-snug text-zinc-300">{s}</span>
            </li>
          ))}
        </ol>
      </div>
    </main>
  );
}
