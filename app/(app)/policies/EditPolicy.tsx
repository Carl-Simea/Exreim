"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { publishPolicy } from "../../policy/actions";
import { Button } from "../_ui/kit";

/** Edit dialog: the policy is written in plain language and compiled into the rules below. */
export default function EditPolicy({ text }: { text: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(text);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setErr(null);
      try {
        await publishPolicy(value);
        setOpen(false);
        router.refresh();
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not save policy");
      }
    });
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        Edit policy
      </Button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-gray-900/30" onClick={() => !pending && setOpen(false)} />
          <div className="relative w-full max-w-2xl rounded-lg border border-gray-200 bg-white shadow-xl">
            <div className="border-b border-gray-200 px-6 py-4">
              <h2 className="text-base font-semibold text-gray-900">Edit expense policy</h2>
              <p className="mt-1 text-[13px] text-gray-500">One rule per line. Saving updates the rules for all new transactions.</p>
            </div>
            <div className="px-6 py-4">
              <textarea
                value={value}
                onChange={(e) => setValue(e.target.value)}
                rows={14}
                maxLength={4000}
                className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm leading-6 text-gray-900 shadow-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
              />
              {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
            </div>
            <div className="flex justify-end gap-2 border-t border-gray-200 px-6 py-4">
              <Button onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="primary" onClick={save} disabled={pending}>
                {pending ? "Saving…" : "Save policy"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
