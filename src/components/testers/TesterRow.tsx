"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveTesterAction, declineTesterAction } from "@/app/actions/testers";

export function TesterActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [days, setDays] = useState(7);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-2">
        <input aria-label="Days" type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} className="field w-16 py-1 text-center text-sm" />
        <button
          disabled={busy}
          onClick={() =>
            start(async () => {
              const r = await approveTesterAction(id, days);
              setMsg(r.error ?? r.ok ?? null);
              router.refresh();
            })
          }
          className="btn-primary min-h-9 px-3 text-sm whitespace-nowrap"
        >
          {busy ? "…" : status === "approved" ? "Approve again" : "Approve"}
        </button>
        {status !== "declined" && (
          <button disabled={busy} onClick={() => start(async () => { await declineTesterAction(id); router.refresh(); })} className="text-xs font-bold text-red-700 hover:underline">
            Decline
          </button>
        )}
      </div>
      {msg && <p className="max-w-[260px] text-right text-xs text-green">{msg}</p>}
    </div>
  );
}
