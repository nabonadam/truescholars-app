"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { CompareResult, Relation } from "@/server/xrayExtras";
import { compareStatusAction, deleteCompareAction, retryCompareAction } from "@/app/actions/xray";
import { Icon } from "../Icons";

export type ComparePaper = { id: string; title: string; short: string; design: string; places: string; sample: string; claim: string; findings: string[]; quality: string; qualityShare: number };

const REL = {
  agree: { label: "Agree", color: "#1f7a4d", dash: "" },
  disagree: { label: "Disagree", color: "#b91c1c", dash: "" },
  extends: { label: "Builds on", color: "#2563eb", dash: "6 4" },
  context: { label: "Same finding, other context", color: "#8a8f8b", dash: "2 4" },
} as const;
const STANCE = {
  supports: { label: "Supports", cls: "bg-green text-white" },
  challenges: { label: "Challenges", cls: "bg-red-600 text-white" },
  mixed: { label: "Mixed", cls: "bg-amber text-ink" },
  silent: { label: "Not addressed", cls: "bg-parchment text-ink-muted" },
} as const;

export function CompareView({ id, status, error, papers, result }: { id: string; status: string; error: string | null; papers: ComparePaper[]; result: CompareResult | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (status !== "reading") return;
    const t = setInterval(async () => {
      const s = await compareStatusAction(id).catch(() => null);
      if (s && s.status !== "reading") router.refresh();
    }, 3500);
    return () => clearInterval(t);
  }, [id, status, router]);

  if (status === "reading")
    return (
      <div className="card mx-auto max-w-xl p-6">
        <h2 className="text-xl font-extrabold">Comparing {papers.length} papers</h2>
        <p className="mt-1 text-ink-muted">Finding where they agree, disagree and leave gaps. Usually under a minute.</p>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-green-tint"><div className="ts-indeterminate h-full w-1/3 rounded-full bg-green" /></div>
      </div>
    );
  if (status === "failed" || !result)
    return (
      <div className="card mx-auto max-w-xl p-6">
        <h2 className="text-xl font-extrabold">This comparison didn&apos;t finish</h2>
        <p className="mt-1 text-ink-muted">{error ?? "Something went wrong."}</p>
        <div className="mt-4 flex gap-2">
          <button className="btn-primary" disabled={busy} onClick={() => start(async () => { const r = await retryCompareAction(id); if (r?.error) setMsg(r.error); else router.refresh(); })}>{busy ? "Starting…" : "Try again"}</button>
          <button className="btn-outline" onClick={() => start(() => deleteCompareAction(id))}>Delete</button>
        </div>
        {msg && <p className="mt-2 text-sm text-red-700">{msg}</p>}
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="card p-5">
        <div className="text-[12px] font-bold tracking-wide text-green uppercase">Synthesis</div>
        <p className="mt-1 text-[16px] leading-relaxed">{result.synthesis}</p>
        {result.methods && <p className="mt-3 text-[14px] text-ink-muted"><b>Designs:</b> {result.methods}</p>}
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <a href={`/api/xray/compare/${id}`} className="inline-flex items-center gap-1 font-bold text-green"><Icon name="download" size={15} /> Download the matrix (CSV, opens in Excel)</a>
          <button type="button" onClick={() => navigator.clipboard.writeText(result.synthesis).catch(() => undefined)} className="inline-flex items-center gap-1 font-bold text-green"><Icon name="copy" size={15} /> Copy the synthesis</button>
          <button type="button" onClick={() => start(() => deleteCompareAction(id))} className="font-bold text-ink-muted">Delete</button>
        </div>
      </div>
      <Network papers={papers} relations={result.relations} />
      <Themes papers={papers} result={result} />
      <Matrix papers={papers} />
      {result.gaps.length > 0 && (
        <div className="card border-l-4 border-l-amber p-5">
          <h2 className="text-lg font-extrabold">Gaps none of these papers cover</h2>
          <ul className="mt-2 flex flex-col gap-1.5 text-[15px]">{result.gaps.map((g, i) => <li key={i} className="flex gap-2"><Icon name="search" size={15} className="mt-1 flex-none text-amber-deep" />{g}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** The papers in a ring, joined where they agree, disagree, build on each other or repeat a finding elsewhere. */
function Network({ papers, relations }: { papers: ComparePaper[]; relations: Relation[] }) {
  const [sel, setSel] = useState<string | null>(null);
  const [kinds, setKinds] = useState<Record<string, boolean>>({ agree: true, disagree: true, extends: true, context: true });
  const W = 640;
  const H = 440;
  const R = papers.length <= 3 ? 130 : 165;
  const pos = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    papers.forEach((p, i) => {
      const a = -Math.PI / 2 + (i / papers.length) * Math.PI * 2;
      m.set(p.id, { x: W / 2 + R * Math.cos(a), y: H / 2 + R * Math.sin(a) });
    });
    return m;
  }, [papers, R]);
  const shown = relations.filter((r) => kinds[r.kind]);
  const focus = sel ? shown.filter((r) => r.a === sel || r.b === sel) : shown;
  const name = (pid: string) => papers.find((p) => p.id === pid)?.short ?? "";
  const counts = Object.fromEntries(Object.keys(REL).map((k) => [k, relations.filter((r) => r.kind === k).length]));
  return (
    <section>
      <h2 className="text-[22px] font-extrabold">Who agrees, who disagrees</h2>
      <p className="text-[13.5px] text-ink-muted">Click a paper to see only its links.</p>
      <div className="mt-3 grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <div className="card p-3">
          <div className="flex flex-wrap gap-2 px-1 pb-2 text-[12.5px]">
            {(Object.keys(REL) as (keyof typeof REL)[]).map((k) => (
              <button key={k} type="button" onClick={() => setKinds({ ...kinds, [k]: !kinds[k] })} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-bold ${kinds[k] ? "border-line bg-white" : "border-transparent bg-parchment opacity-50"}`}>
                <svg width="22" height="6"><line x1="0" y1="3" x2="22" y2="3" stroke={REL[k].color} strokeWidth="2.5" strokeDasharray={REL[k].dash} /></svg>
                {REL[k].label} ({counts[k]})
              </button>
            ))}
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="How the papers relate">
            {shown.map((r, i) => {
              const a = pos.get(r.a)!;
              const b = pos.get(r.b)!;
              const on = !sel || r.a === sel || r.b === sel;
              const mx = (a.x + b.x) / 2 + (W / 2 - (a.x + b.x) / 2) * 0.25;
              const my = (a.y + b.y) / 2 + (H / 2 - (a.y + b.y) / 2) * 0.25;
              return <path key={i} d={`M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}`} fill="none" stroke={REL[r.kind].color} strokeWidth={on ? 2.6 : 1} strokeDasharray={REL[r.kind].dash} opacity={on ? 0.9 : 0.15} />;
            })}
            {papers.map((p) => {
              const c = pos.get(p.id)!;
              const on = !sel || sel === p.id || focus.some((r) => r.a === p.id || r.b === p.id);
              const right = c.x >= W / 2;
              return (
                <g key={p.id} onClick={() => setSel(sel === p.id ? null : p.id)} style={{ cursor: "pointer" }} opacity={on ? 1 : 0.35}>
                  <circle cx={c.x} cy={c.y} r={sel === p.id ? 13 : 10} fill={p.qualityShare >= 0.7 ? "#0f3d2a" : p.qualityShare >= 0.45 ? "#f4a261" : "#b91c1c"} stroke="white" strokeWidth="3" />
                  <text x={c.x + (right ? 16 : -16)} y={c.y + 4} textAnchor={right ? "start" : "end"} fontSize="13" fontWeight={700} fill="#13261c">{p.short}</text>
                </g>
              );
            })}
          </svg>
          <p className="px-1 text-[12px] text-ink-muted">Dot colour = quality check: green strong, amber moderate, red weak.</p>
        </div>
        <div className="card max-h-[520px] overflow-y-auto p-4">
          <h3 className="font-extrabold">{sel ? `Links for ${name(sel)}` : "All links"}</h3>
          {focus.length ? (
            <ul className="mt-2 flex flex-col gap-2.5">
              {focus.map((r, i) => (
                <li key={i} className="border-l-4 pl-3 text-[14px]" style={{ borderColor: REL[r.kind].color }}>
                  <div className="text-[12px] font-bold" style={{ color: REL[r.kind].color }}>{REL[r.kind].label}{r.about ? ` · ${r.about}` : ""}</div>
                  <div className="font-bold">{name(r.a)} ↔ {name(r.b)}</div>
                  <div className="text-ink-muted">{r.why}</div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[14px] text-ink-muted">No links of the chosen kinds.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function Themes({ papers, result }: { papers: ComparePaper[]; result: CompareResult }) {
  const [cell, setCell] = useState<{ t: number; p: string } | null>(null);
  if (!result.themes.length) return null;
  const note = cell ? result.themes[cell.t].stances.find((s) => s.id === cell.p) : null;
  return (
    <section>
      <h2 className="text-[22px] font-extrabold">Themes across the papers</h2>
      <p className="text-[13.5px] text-ink-muted">Where each paper stands on each theme. Click a cell for the detail.</p>
      <div className="card mt-3 overflow-x-auto p-3">
        <table className="w-full min-w-[560px] border-separate border-spacing-1 text-[13px]">
          <thead>
            <tr>
              <th className="w-48 text-left font-bold text-ink-muted">Theme</th>
              {papers.map((p) => <th key={p.id} className="px-1 text-center font-bold" title={p.title}>{p.short}</th>)}
            </tr>
          </thead>
          <tbody>
            {result.themes.map((t, ti) => (
              <tr key={ti}>
                <td className="pr-2 font-bold">{t.theme}</td>
                {papers.map((p) => {
                  const st = t.stances.find((s) => s.id === p.id);
                  const k = st?.stance ?? "silent";
                  return (
                    <td key={p.id} className="p-0">
                      <button type="button" onClick={() => setCell(cell?.t === ti && cell.p === p.id ? null : { t: ti, p: p.id })} className={`h-9 w-full rounded-sm text-[11.5px] font-bold ${STANCE[k].cls} ${cell?.t === ti && cell.p === p.id ? "ring-2 ring-ink" : ""}`}>
                        {STANCE[k].label}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {note && cell && (
          <p className="mt-2 rounded-sm bg-parchment p-3 text-[14px]"><b>{papers.find((p) => p.id === cell.p)?.short}</b> on <b>{result.themes[cell.t].theme}</b>: {note.note || STANCE[note.stance].label}</p>
        )}
      </div>
    </section>
  );
}

function Matrix({ papers }: { papers: ComparePaper[] }) {
  return (
    <section>
      <h2 className="text-[22px] font-extrabold">Side by side</h2>
      <div className="card mt-3 overflow-x-auto p-0">
        <table className="w-full min-w-[900px] text-left text-[13.5px]">
          <thead className="bg-parchment text-[12px] tracking-wide text-ink-muted uppercase">
            <tr>{["Paper", "Design", "Data from", "Sample", "Main claim", "Key findings", "Quality"].map((h) => <th key={h} className="p-3 font-bold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line align-top">
            {papers.map((p) => (
              <tr key={p.id}>
                <td className="w-52 p-3"><Link href={`/tools/xray/${p.id}`} className="font-bold text-green">{p.short}</Link><div className="mt-0.5 text-[12.5px] text-ink-muted">{p.title}</div></td>
                <td className="p-3">{p.design}</td>
                <td className="p-3">{p.places || "—"}</td>
                <td className="p-3">{p.sample || "—"}</td>
                <td className="p-3">{p.claim}</td>
                <td className="p-3"><ul className="list-disc space-y-1 pl-4">{p.findings.slice(0, 3).map((f, i) => <li key={i}>{f}</li>)}</ul></td>
                <td className="p-3 font-bold whitespace-nowrap">{p.quality}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
