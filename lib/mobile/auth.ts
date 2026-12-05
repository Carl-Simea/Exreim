import { timingSafeEqual } from "node:crypto";

/** Phone API guard. With MOBILE_API_TOKEN set it is required; production refuses to run without one. */
export function mobileAuthError(req: Request): Response | null {
  const want = process.env.MOBILE_API_TOKEN;
  if (!want) {
    return process.env.NODE_ENV === "production"
      ? Response.json({ error: "MOBILE_API_TOKEN is not set" }, { status: 503 })
      : null;
  }
  const got = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const ok = got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  return ok ? null : Response.json({ error: "unauthorized" }, { status: 401 });
}
