"use client";

import { useActionState, useTransition, useState } from "react";
import { createMapAction, mapFromProjectAction } from "@/app/actions/map";

export function NewMap() {
  const [state, action, pending] = useActionState(createMapAction, undefined);
  return (
    <form action={action} className="card flex flex-col gap-4 p-6">
      <div>
        <label className="label" htmlFor="query">Papers to start from</label>
        <textarea id="query" name="query" required rows={4} className="field font-mono text-sm" placeholder={"10.1080/17565529.2020.1795611\nAspirations, capabilities and the social production of immobility\n…one per line: DOIs, links or titles"} />
        <p className="mt-1 text-[12.5px] text-ink-muted">One paper gives the map around it; several give the map of how they connect. Up to 30.</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        Papers on the map
        <select name="size" defaultValue="50" className="field w-auto py-1.5 text-sm">
          <option value="30">30 (quick)</option>
          <option value="50">50</option>
          <option value="75">75</option>
          <option value="100">100 (the wider field)</option>
        </select>
      </label>
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <button className="btn-amber self-start" disabled={pending}>{pending ? "Starting…" : "Build the map"}</button>
    </form>
  );
}

export function MapFromSearch({ projectId, has }: { projectId: string; has?: string }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  if (has)
    return (
      <a href={`/tools/map/${has}`} className="btn-outline min-h-9 px-3 text-sm">Open its map</a>
    );
  return (
    <>
      <button
        disabled={busy}
        onClick={() =>
          start(async () => {
            const r = await mapFromProjectAction(projectId);
            if (r?.error) setMsg(r.error);
          })
        }
        className="btn-outline min-h-9 px-3 text-sm"
      >
        {busy ? "Starting…" : "Map it"}
      </button>
      {msg && <span className="text-sm text-red-700">{msg}</span>}
    </>
  );
}
