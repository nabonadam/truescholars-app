"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { auditMarkAction, startAuditAction } from "@/app/actions/data";
import { type P2dCell, type P2dVar, show } from "@/lib/paperData";
import { Icon } from "../Icons";
import { imageUrl } from "./pages";
import type { WsAudit, WsAuditSummary, WsProject, WsSheet } from "./Workspace";

/**
 * The spot-check: a few forms picked at random; for each, every recorded answer is shown next to the
 * paper and the client confirms it matches, or corrects it. The result is an accuracy figure for the
 * whole dataset that can be reported in a methods section.
 */
export function SpotCheck({ project, sheets, setSheets, audit, summary: initial, onDone }: { project: WsProject; sheets: WsSheet[]; setSheets: (f: (s: WsSheet[]) => WsSheet[]) => void; audit: WsAudit; summary: WsAuditSummary; onDone: () => void }) {
  const router = useRouter();
  const [summary, setSummary] = useState(initial);
  const [checks, setChecks] = useState(audit?.checks ?? {});
  const [n, setN] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = audit?.picked ?? [];
  const [current, setCurrent] = useState(picked.find((id) => Object.keys(audit?.checks[id] ?? {}).length < project.codebook.length) ?? picked[0]);
  const [page, setPage] = useState(1);
  const [focus, setFocus] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const read = sheets.filter((s) => s.status === "done").length;

  async function pick() {
    if (audit && !confirm("Pick new forms? The current spot-check will be replaced.")) return;
    setBusy(true);
    setError(null);
    const r = await startAuditAction(project.id, n);
    setBusy(false);
    if (r?.error) setError(r.error);
    else router.refresh();
  }

  async function mark(sheetId: string, marks: { name: string; value?: P2dCell["v"] }[]) {
    setBusy(true);
    setError(null);
    const r = await auditMarkAction(project.id, sheetId, marks);
    setBusy(false);
    if ("error" in r && r.error) return setError(r.error);
    if ("summary" in r && r.summary) setSummary(r.summary);
    // mirror the change locally: the verdicts, and any corrected values
    setChecks((c) => {
      const next = { ...c, [sheetId]: { ...(c[sheetId] ?? {}) } };
      const sheet = sheets.find((s) => s.id === sheetId);
      for (const m of marks) {
        const was = next[sheetId][m.name] && !next[sheetId][m.name].ok ? (next[sheetId][m.name] as { was: P2dCell["v"] }).was : sheet?.values[m.name]?.v ?? null;
        next[sheetId][m.name] = m.value === undefined || JSON.stringify(m.value) === JSON.stringify(was) ? { ok: true } : { ok: false, was, now: m.value };
      }
      return next;
    });
    setSheets((ss) => ss.map((s) => (s.id !== sheetId ? s : { ...s, values: { ...s.values, ...Object.fromEntries(marks.map((m) => [m.name, { ...(s.values[m.name] ?? { conf: "high" }), ...(m.value !== undefined ? { v: m.value, edited: true } : {}), ok: true } as P2dCell])) } })));
    setEditing(null);
  }

  if (!audit || !picked.length) {
    return (
      <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="card flex flex-col gap-4 p-6">
          <h2 className="text-xl font-extrabold">Spot-check the data against the paper</h2>
          <p className="text-sm text-ink-muted">
            When the forms are recorded and checked, pick a few at random. You&apos;ll see every answer that was recorded for those forms next to the paper, and confirm each one matches, or correct it. The result is an accuracy figure for your dataset that you can report in your methods.
          </p>
          <label className="flex items-center gap-3 text-sm font-bold">
            Forms to check
            <select value={n} onChange={(e) => setN(Number(e.target.value))} className="field w-24">
              {[1, 2, 3, 5, 10].filter((x) => x <= Math.max(1, read)).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <span className="font-normal text-ink-muted">of {read} recorded</span>
          </label>
          <button type="button" className="btn-amber self-start" disabled={busy || !read} onClick={pick}><Icon name="search" size={16} /> Pick forms at random</button>
          {error && <p className="text-sm text-red-700">{error}</p>}
        </div>
        <aside className="h-fit rounded-md bg-parchment p-5 text-sm text-ink-muted">
          <h3 className="font-bold text-ink">Why random?</h3>
          <p className="mt-2">Forms picked at random stand for the whole stack, so how well they match tells you how accurate the rest is likely to be. Do this after you&apos;ve finished step 4, so it checks your final data.</p>
        </aside>
      </section>
    );
  }

  const sheet = sheets.find((s) => s.id === current) ?? sheets.find((s) => s.id === picked[0])!;
  const sheetChecks = checks[sheet.id] ?? {};
  const pages = sheet.pageKeys.length;
  const onPage = project.codebook.filter((v) => Math.min(v.page, pages) === page);
  const unchecked = onPage.filter((v) => !sheetChecks[v.name]);
  const focused = focus ? sheet.values[focus]?.box : undefined;
  const key = sheet.pageKeys[page - 1];

  return (
    <section className="flex flex-col gap-4">
      <div className="card flex flex-wrap items-center gap-x-6 gap-y-2 p-4 text-sm">
        <span><b>{summary?.checked ?? 0}</b> of {summary?.total ?? 0} answers checked</span>
        <span className="text-green"><b>{summary?.matched ?? 0}</b> matched</span>
        <span className="text-amber-deep"><b>{summary?.wrong ?? 0}</b> corrected</span>
        {summary?.pct !== null && summary?.pct !== undefined && <span className="font-bold">{summary.pct}% accurate so far</span>}
        <button type="button" className="ml-auto text-xs font-bold text-ink-muted underline" disabled={busy} onClick={pick}>Pick different forms</button>
      </div>

      {summary?.finished && summary.sentence && (
        <div className="flex flex-col gap-2 rounded-md bg-green-tint p-5 text-green">
          <b className="text-lg">Spot-check complete: {summary.pct}% of answers matched the paper.</b>
          <p className="text-sm">For your methods section: “{summary.sentence}”</p>
          <div className="flex flex-wrap gap-3">
            <a className="btn-primary" href={`/api/data/${project.id}/export?fmt=spotcheck`}><Icon name="download" size={16} /> Spot-check report</a>
            <button type="button" className="btn-amber" onClick={onDone}>Download the dataset</button>
          </div>
          {summary.wrong > 0 && <p className="text-sm">Some answers were wrong. Consider checking a few more forms, or the answers flagged in step 4, before you analyse.</p>}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {picked.map((id) => {
          const s = sheets.find((x) => x.id === id);
          const done = Object.keys(checks[id] ?? {}).length;
          return (
            <button key={id} type="button" onClick={() => { setCurrent(id); setPage(1); setFocus(null); }} className={`rounded-full px-4 py-1.5 text-sm font-bold ${id === sheet.id ? "bg-green text-white" : "bg-parchment"}`}>
              Form {s?.n} <span className="font-normal">· {done}/{project.codebook.length}</span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr]">
        <div className="card overflow-hidden lg:sticky lg:top-4 lg:h-fit">
          <div className="flex items-center justify-between border-b border-line px-3 py-2 text-sm font-bold">
            Form {sheet.n} on paper
            <span className="flex gap-1">
              {sheet.pageKeys.map((_, i) => <button key={i} type="button" onClick={() => { setPage(i + 1); setFocus(null); }} className={`rounded px-2 py-0.5 text-xs ${page === i + 1 ? "bg-green text-white" : "bg-parchment"}`}>p{i + 1}</button>)}
            </span>
          </div>
          {key && (
            <div className="relative max-h-[78vh] overflow-auto">
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageUrl(project.id, key)} alt={`Form ${sheet.n}, page ${page}`} className="block w-full" />
                {focused && focused.p === page && <span className="pointer-events-none absolute rounded-sm border-[3px] border-amber bg-amber/15" style={{ left: `${focused.x / 10}%`, top: `${focused.y / 10}%`, width: `${focused.w / 10}%`, height: `${focused.h / 10}%` }} />}
              </div>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Page {page}: {onPage.length} answer{onPage.length === 1 ? "" : "s"}</h3>
            {unchecked.length > 0 && (
              <button type="button" className="btn-primary" disabled={busy} onClick={() => mark(sheet.id, unchecked.map((v) => ({ name: v.name })))}>
                <Icon name="check" size={16} /> All {unchecked.length} remaining on this page match
              </button>
            )}
            {!unchecked.length && page < pages && <button type="button" className="btn-outline" onClick={() => { setPage(page + 1); setFocus(null); }}>Next page →</button>}
            {!unchecked.length && page === pages && picked.indexOf(sheet.id) < picked.length - 1 && <button type="button" className="btn-outline" onClick={() => { setCurrent(picked[picked.indexOf(sheet.id) + 1]); setPage(1); setFocus(null); }}>Next form →</button>}
          </div>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <ul className="flex flex-col gap-1.5">
            {onPage.map((v) => {
              const c = sheetChecks[v.name];
              const val = sheet.values[v.name]?.v ?? null;
              return (
                <li key={v.name} onMouseEnter={() => setFocus(v.name)} onFocus={() => setFocus(v.name)} className={`rounded-sm border p-2.5 text-sm ${c ? (c.ok ? "border-green/40 bg-green-tint/50" : "border-amber/50 bg-amber-tint/60") : "border-line bg-white"}`}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] text-ink-muted">{v.label}</div>
                      <div className="font-bold">{label(v, val)}</div>
                      {c && !c.ok && <div className="text-xs text-amber-deep">Recorded as {label(v, c.was)} · corrected</div>}
                    </div>
                    {!c || editing !== v.name ? (
                      <span className="flex flex-none gap-1">
                        <button type="button" disabled={busy} onClick={() => mark(sheet.id, [{ name: v.name }])} className={`rounded-sm px-2.5 py-1 text-xs font-bold ${c?.ok ? "bg-green text-white" : "border border-green text-green"}`} aria-label="Matches the paper">✓ Matches</button>
                        <button type="button" disabled={busy} onClick={() => setEditing(v.name)} className="rounded-sm border border-line px-2.5 py-1 text-xs font-bold text-ink-muted" aria-label="Wrong: correct it">✗ Wrong</button>
                      </span>
                    ) : null}
                  </div>
                  {editing === v.name && <Fix v={v} value={val} busy={busy} onSave={(value) => mark(sheet.id, [{ name: v.name, value }])} onCancel={() => setEditing(null)} />}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}

function label(v: P2dVar, val: P2dCell["v"] | undefined) {
  if (v.type === "single" && typeof val === "number") return `${val} = ${v.options?.find((o) => o.code === val)?.label ?? "?"}`;
  if (v.type === "multi" && Array.isArray(val) && val.length) return val.map((c) => v.options?.find((o) => o.code === c)?.label ?? c).join(", ");
  return show(val) === "blank" ? "Blank" : show(val);
}

function Fix({ v, value, busy, onSave, onCancel }: { v: P2dVar; value: P2dCell["v"]; busy: boolean; onSave: (v: P2dCell["v"]) => void; onCancel: () => void }) {
  const [multi, setMulti] = useState<number[]>(Array.isArray(value) ? value : []);
  const [text, setText] = useState(value === null || Array.isArray(value) ? "" : String(value));
  const opts = useMemo(() => v.options ?? [], [v.options]);
  return (
    <div className="mt-2 flex flex-col gap-1.5 border-t border-line pt-2">
      <span className="text-xs font-bold text-ink-muted">What does the paper say?</span>
      {v.type === "single" && (
        <div className="flex flex-wrap gap-1.5">
          {opts.map((o) => <button key={o.code} type="button" disabled={busy} onClick={() => onSave(o.code)} className="rounded-sm border border-line px-2.5 py-1.5 text-xs hover:border-green"><b className="mr-1 font-mono">{o.code}</b>{o.label}</button>)}
          <button type="button" disabled={busy} onClick={() => onSave(null)} className="rounded-sm border border-line px-2.5 py-1.5 text-xs text-ink-muted">Blank</button>
        </div>
      )}
      {v.type === "multi" && (
        <div className="flex flex-col gap-1">
          {opts.map((o) => (
            <label key={o.code} className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={multi.includes(o.code)} onChange={(e) => setMulti((m) => (e.target.checked ? [...m, o.code] : m.filter((x) => x !== o.code)))} /> {o.label}
            </label>
          ))}
          <button type="button" disabled={busy} onClick={() => onSave(multi)} className="btn-outline self-start">Save</button>
        </div>
      )}
      {(v.type === "number" || v.type === "text" || v.type === "date") && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onSave(text.trim() === "" ? null : v.type === "number" ? Number(text) : text.trim()); }}>
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} type={v.type === "number" ? "number" : v.type === "date" ? "date" : "text"} step="any" className="field flex-1 text-sm" />
          <button disabled={busy} className="btn-outline">Save</button>
        </form>
      )}
      <button type="button" onClick={onCancel} className="self-start text-xs font-bold text-ink-muted underline">Cancel</button>
    </div>
  );
}
