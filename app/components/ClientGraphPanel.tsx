"use client";

import { useEffect, useState } from "react";
import type { ClientGraphData } from "@/lib/scoring/dashboard";
import { ClientGraph } from "@/lib/scoring/ui/ClientGraph";
import { loadClientGraph } from "../actions";

/** Loads after first paint so the dashboard itself stays instant. Refreshes once a minute (server caches 60s). */
export default function ClientGraphPanel() {
  const [data, setData] = useState<ClientGraphData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () =>
      loadClientGraph().then((r) => {
        if (!live) return;
        if (r.ok) setData(r.data);
        else setError(r.error);
      });
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  if (error && !data) return null;
  if (!data) return <div className="h-64 animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.02]" />;
  return <ClientGraph data={data} />;
}
