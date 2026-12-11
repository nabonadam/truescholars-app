"use client";

import { useTransition, useState } from "react";
import { listenFromAction } from "@/app/actions/listen";
import { Icon } from "../Icons";

/** "Listen" on a paper elsewhere in the app: opens it in the Article Reader. */
export function ListenButton({ source, projectId, paperId, className }: { source: "find" | "lit"; projectId: string; paperId: string; className?: string }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const r = await listenFromAction(source, projectId, paperId);
            if (r?.error) setMsg(r.error);
          })
        }
        className={className ?? "inline-flex items-center gap-1 font-bold text-green"}
      >
        <Icon name="headphones" size={15} /> {busy ? "Opening…" : "Listen"}
      </button>
      {msg && <span className="text-sm text-red-700">{msg}</span>}
    </>
  );
}
