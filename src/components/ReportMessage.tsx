"use client";

import { useState, useTransition } from "react";
import { reportMessageAction } from "@/app/actions/orderRoom";

/** Report an abusive or inappropriate message to the admins. */
export function ReportMessage({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "done" | string>("idle");
  const [busy, start] = useTransition();
  if (state === "done") return <span className="text-[11px] text-ink-muted">Reported. Our team will review it.</span>;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        if (!confirm("Report this message as abusive or inappropriate? Our team will review it.")) return;
        start(async () => {
          const r = await reportMessageAction(id);
          setState(r.error ?? "done");
        });
      }}
      className="text-[11px] text-ink-muted underline-offset-2 hover:text-red-700 hover:underline"
    >
      {busy ? "Reporting…" : state !== "idle" ? state : "Report"}
    </button>
  );
}
