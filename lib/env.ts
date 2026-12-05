// Public base URL of this deployment. Never hardcode localhost: Vercel previews each get their own URL.
export function appUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL ?? process.env.PUBLIC_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}
