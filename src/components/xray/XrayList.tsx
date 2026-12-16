"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { compareAction } from "@/app/actions/xray";
import { Icon } from "../Icons";

export type ListItem = { id: string; title: string; status: string; sub: string };

/** Your X-rays, with boxes to tick for a side-by-side comparison. */
export function XrayList({ items, compares }: { items: ListItem[]; compares: { id: string; title: string; status: string; when: string }[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const ready = items.filter((i) => i.status === "ready");
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 12 ? p : [...p, id]));
  return (
    <div>
      <h2 className="text-2xl font-extrabold">Your X-rays</h2>
      {ready.length >= 2 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-sm border border-dashed border-green bg-green-tint/40 p-3 text-[14px]">
          <Icon name="layers" size={16} className="text-green" />
          <span className="min-w-0 flex-1">{picked.length ? `${picked.length} chosen` : "Tick two or more papers to compare them: where they agree, disagree and leave gaps."}</span>
          <button
            type="button"
            className="btn-primary min-h-9 px-3 text-[13px]"
            disabled={busy}
            onClick={() => {
              if (picked.length < 2) return setError("Tick at least two finished X-rays.");
              start(async () => {
                setError(null);
                const r = await compareAction(picked);
                if (r?.error) setError(r.error);
              });
            }}
          >
            {busy ? "Starting…" : "Compare"}
          </button>
          {error && <span className="basis-full text-[13px] text-red-700">{error}</span>}
        </div>
      )}
      {items.length ? (
        <ul className="mt-3 flex flex-col gap-2">
          {items.map((x) => (
            <li key={x.id} className="flex items-center gap-2">
              {ready.length >= 2 && (
                <input type="checkbox" aria-label={`Compare ${x.title}`} disabled={x.status !== "ready"} checked={picked.includes(x.id)} onChange={() => { toggle(x.id); setError(null); }} className="h-4 w-4 flex-none accent-[#0f3d2a]" />
              )}
              <Link href={`/tools/xray/${x.id}`} className="card flex min-w-0 flex-1 items-center gap-3 p-3 no-underline hover:border-green">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-green-tint text-green"><Icon name="xray" size={18} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{x.title}</span>
                  <span className="text-[13px] text-ink-muted">{x.sub}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-ink-muted">Your X-rays will appear here.</p>
      )}
      {compares.length > 0 && (
        <>
          <h3 className="mt-6 text-lg font-extrabold">Your comparisons</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {compares.map((c) => (
              <li key={c.id}>
                <Link href={`/tools/xray/compare/${c.id}`} className="card flex items-center gap-3 p-3 no-underline hover:border-green">
                  <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-amber-tint text-amber-deep"><Icon name="layers" size={16} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold text-ink">{c.title}</span>
                    <span className="text-[13px] text-ink-muted">{c.status === "reading" ? "Comparing…" : c.status === "failed" ? "Needs attention" : c.when}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
