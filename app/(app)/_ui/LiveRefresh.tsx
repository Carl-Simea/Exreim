"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the current page when the database changes (/api/stream), polling every 5s as a fallback. */
export default function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const refresh = () => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        router.refresh();
      }, 300);
    };
    const startPolling = () => {
      poll ??= setInterval(() => document.visibilityState === "visible" && router.refresh(), 5000);
    };
    if (typeof EventSource === "undefined") {
      startPolling();
      return () => void (poll && clearInterval(poll));
    }
    let failures = 0;
    const es = new EventSource("/api/stream");
    es.addEventListener("change", () => {
      failures = 0;
      refresh();
    });
    es.onerror = () => {
      if (++failures >= 4) {
        es.close();
        startPolling();
      }
    };
    return () => {
      es.close();
      if (poll) clearInterval(poll);
      if (t) clearTimeout(t);
    };
  }, [router]);
  return null;
}
