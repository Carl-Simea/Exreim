// GET /api/stream: server-sent events fed by a MongoDB change stream (lib/sponsors/mongodb-live.ts).
// Serverless functions can't hold a socket forever, so each connection lives ~50s and the browser's
// EventSource reconnects on its own (we send `retry: 1000`). No missed updates in practice: the client
// re-renders from the database on reconnect.
import { watchActivity, type LiveEvent, type LiveMode } from "@/lib/sponsors/mongodb-live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LIFETIME_MS = 50_000;
const HEARTBEAT_MS = 15_000;

export async function GET(req: Request) {
  const enc = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        clearTimeout(life);
        abort.abort();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      send("retry: 1000\n\n");
      const beat = setInterval(() => send(": keep-alive\n\n"), HEARTBEAT_MS);
      const life = setTimeout(close, LIFETIME_MS);
      abort.signal.addEventListener("abort", close, { once: true });

      void watchActivity(
        (e: LiveEvent) => send(`event: change\ndata: ${JSON.stringify(e)}\n\n`),
        abort.signal,
        (mode: LiveMode) => send(`event: mode\ndata: ${JSON.stringify({ mode })}\n\n`),
      ).finally(close);
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
