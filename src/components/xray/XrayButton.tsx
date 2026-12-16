"use client";

import { useState, useTransition } from "react";
import { xrayFromAction } from "@/app/actions/xray";
import { Icon } from "../Icons";

/** "X-ray" on a paper elsewhere in the app: breaks it down in Paper X-ray. */
export function XrayButton({ source, paperId, parentId, className, label = "X-ray" }: { source: "find" | "lit" | "listen"; paperId: string; parentId?: string; className?: string; label?: string }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const r = await xrayFromAction(source, paperId, parentId);
            if (r?.error) setMsg(r.error);
          })
        }
        className={className ?? "inline-flex items-center gap-1 font-bold text-green"}
      >
        <Icon name="xray" size={15} /> {busy ? "Opening…" : label}
      </button>
      {msg && <span className="text-sm text-red-700">{msg}</span>}
    </>
  );
}
