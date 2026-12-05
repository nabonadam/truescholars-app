"use client";

import { useEffect, useMemo, useState } from "react";
import { setCellAction } from "@/app/actions/data";
import { type Box, type Flag, type P2dCell, type P2dVar, cellProblems, show } from "@/lib/paperData";
import { Icon } from "../Icons";
import { imageUrl } from "./pages";
import type { WsProject, WsSheet } from "./Workspace";

/** Checking answers: each doubtful one next to its place on the paper, then the whole dataset. */
export function Review({ project, sheets, setSheets, flags, onDone }: { project: WsProject; sheets: WsSheet[]; setSheets: (f: (s: WsSheet[]) => WsSheet[]) => void; flags: Flag[]; onDone: () => void }) {
  const [view, setView] = useState<"flags" | "table">(flags.length ? "flags" : "table");
  const [pos, setPos] = useState(0);
  const [open, setOpen] = useState<{ sheetId: string; var: string } | null>(null);
  const byName = useMemo(() => new Map(project.codebook.map((v) => [v.name, v])), [project.codebook]);
  // one entry per answer (an answer can have several reasons)
  const queue = useMemo(() => {
    const seen = new Map<string, Flag & { reasons: string[] }>();
    for (const f of flags) {
      const k = `${f.sheetId}:${f.var}`;
      const e = seen.get(k);
      if (e) e.reasons.push(f.reason);
      else seen.set(k, { ...f, reasons: [f.reason] });
    }
    return [...seen.values()];
  }, [flags]);
  const current = queue[Math.min(pos, queue.length - 1)];

  function apply(sheetId: string, name: string, cell: P2dCell) {
    setSheets((ss) => ss.map((s) => (s.id === sheetId ? { ...s, values: { ...s.values, [name]: cell } } : s)));
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setView("flags")} className={`rounded-full px-4 py-1.5 text-sm font-bold ${view === "flags" ? "bg-green text-white" : "bg-parchment"}`}>To check ({queue.length})</button>
        <button type="button" onClick={() => setView("table")} className={`rounded-full px-4 py-1.5 text-sm font-bold ${view === "table" ? "bg-green text-white" : "bg-parchment"}`}>All data</button>
        {!queue.length && <button type="button" className="btn-amber ml-auto" onClick={onDone}><Icon name="download" size={16} /> Download the dataset</button>}
      </div>

      {view === "flags" && (queue.length && current ? (
        <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
          <div className="card flex flex-col gap-3 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-bold">Form {current.n} · <code>{current.var}</code></span>
              <span className="text-ink-muted">{Math.min(pos, queue.length - 1) + 1} of {queue.length}</span>
            </div>
            <p className="text-[15px] font-bold">{byName.get(current.var)?.label}</p>
            <ul className="flex flex-col gap-1">
              {current.reasons.map((r) => <li key={r} className="flex items-start gap-2 rounded-sm bg-amber-tint px-3 py-1.5 text-sm text-amber-deep"><Icon name="search" size={14} className="mt-0.5 flex-none" /> {r}</li>)}
            </ul>
            <PaperView project={project} sheet={sheets.find((s) => s.id === current.sheetId)!} name={current.var} />
          </div>
          <div className="card h-fit p-5">
            <CellEditor
              key={`${current.sheetId}:${current.var}`}
              project={project}
              v={byName.get(current.var)!}
              sheet={sheets.find((s) => s.id === current.sheetId)!}
              onSaved={(cell) => {
                apply(current.sheetId, current.var, cell);
                // the list shrinks when the answer is settled; stay at the same position for the next one
              }}
              onSkip={() => setPos((p) => (p + 1) % queue.length)}
              autoFocus
            />
            <div className="mt-4 flex justify-between text-sm">
              <button type="button" className="font-bold text-ink-muted" onClick={() => setPos((p) => (p - 1 + queue.length) % queue.length)}>‹ Previous</button>
              <button type="button" className="font-bold text-ink-muted" onClick={() => setPos((p) => (p + 1) % queue.length)}>Next ›</button>
            </div>
          </div>
        </div>
      ) : (
        <div className="card flex flex-col items-center gap-3 p-10 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-green-tint text-green"><Icon name="check" size={24} /></span>
          <h2 className="text-xl font-extrabold">Nothing left to check</h2>
          <p className="max-w-md text-sm text-ink-muted">Every answer was read with confidence or has been confirmed by you. You can still look through all the data, or download it.</p>
          <button type="button" className="btn-amber" onClick={onDone}>Download the dataset</button>
        </div>
      ))}

      {view === "table" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
          <div className="card min-w-0 overflow-auto">
            <table className="text-[13px]">
              <thead className="sticky top-0 bg-parchment text-left">
                <tr>
                  <th className="sticky left-0 bg-parchment px-3 py-2">Form</th>
                  {project.codebook.map((v) => <th key={v.name} className="px-3 py-2 font-mono whitespace-nowrap" title={v.label}>{v.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {sheets.filter((s) => s.status === "done").map((s) => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="sticky left-0 bg-white px-3 py-1.5 font-bold">{s.n}</td>
                    {project.codebook.map((v) => {
                      const c = s.values[v.name];
                      const bad = cellProblems(v, c, s.values, byName).length > 0;
                      const isOpen = open?.sheetId === s.id && open.var === v.name;
                      return (
                        <td key={v.name} className="px-1 py-0.5">
                          <button type="button" onClick={() => setOpen({ sheetId: s.id, var: v.name })} className={`w-full rounded px-2 py-1 text-left whitespace-nowrap ${isOpen ? "ring-2 ring-green" : ""} ${bad ? "bg-amber-tint text-amber-deep" : c?.edited ? "bg-green-tint" : ""}`} title={c?.raw ?? ""}>
                            {display(v, c?.v)}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {open && (
            <div className="card h-fit w-full p-4 lg:w-[380px]">
              <div className="mb-2 flex items-center justify-between text-sm font-bold">
                Form {sheets.find((s) => s.id === open.sheetId)?.n} · <code>{open.var}</code>
                <button type="button" onClick={() => setOpen(null)} aria-label="Close" className="text-ink-muted">✕</button>
              </div>
              <PaperView project={project} sheet={sheets.find((s) => s.id === open.sheetId)!} name={open.var} small />
              <div className="mt-3">
                <CellEditor key={`${open.sheetId}:${open.var}`} project={project} v={byName.get(open.var)!} sheet={sheets.find((s) => s.id === open.sheetId)!} onSaved={(cell) => apply(open.sheetId, open.var, cell)} />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function display(v: P2dVar, val: P2dCell["v"] | undefined) {
  if (val === null || val === undefined || val === "" || (Array.isArray(val) && !val.length)) return <span className="text-ink-muted">·</span>;
  if (v.type === "single" && typeof val === "number") return `${val} ${v.options?.find((o) => o.code === val)?.label ?? ""}`.slice(0, 24);
  return show(val).slice(0, 24);
}

/** The answer's spot on the paper, zoomed in, with the option to see the whole page. */
function PaperView({ project, sheet, name, small = false }: { project: WsProject; sheet: WsSheet; name: string; small?: boolean }) {
  const cell = sheet.values[name];
  const v = project.codebook.find((x) => x.name === name);
  const box: Box | undefined = cell?.box;
  const pageNo = box?.p ?? v?.page ?? 1;
  const key = sheet.pageKeys[pageNo - 1] ?? sheet.pageKeys[0];
  const [full, setFull] = useState(!box);
  useEffect(() => setFull(!box), [box, name, sheet.id]);
  if (!key) return null;
  const src = imageUrl(project.id, key);
  return (
    <div className="flex flex-col gap-2">
      {box && !full ? <Crop src={src} box={box} max={small ? 220 : 340} /> : <FullPage src={src} box={box} small={small} />}
      <div className="flex flex-wrap items-center gap-3 text-xs text-ink-muted">
        <span>Page {pageNo}{cell?.raw ? ` · read as: “${cell.raw}”` : ""}</span>
        {box && <button type="button" className="font-bold text-green underline" onClick={() => setFull((f) => !f)}>{full ? "Zoom to the answer" : "See the whole page"}</button>}
        <a href={src} target="_blank" rel="noreferrer" className="font-bold text-green underline">Open full size</a>
      </div>
    </div>
  );
}

function Crop({ src, box, max }: { src: string; box: Box; max: number }) {
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const x0 = Math.max(0, box.x - 70), y0 = Math.max(0, box.y - 45);
  const x1 = Math.min(1000, box.x + box.w + 70), y1 = Math.min(1000, box.y + box.h + 45);
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  const ratio = nat ? (bh * nat.h) / (bw * nat.w) : 0.3;
  return (
    <div className="overflow-hidden rounded-sm border border-line bg-white" style={{ maxHeight: max }}>
      <div className="relative w-full" style={{ paddingTop: `${Math.min(ratio * 100, 140)}%` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="The answer on the paper"
          onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className="absolute max-w-none select-none"
          style={{ left: `${(-x0 / bw) * 100}%`, top: `${(-y0 / bh) * 100}%`, width: `${(1000 / bw) * 100}%`, height: `${(1000 / bh) * 100}%` }}
        />
        <span className="pointer-events-none absolute rounded-sm border-2 border-amber" style={{ left: `${((box.x - x0) / bw) * 100}%`, top: `${((box.y - y0) / bh) * 100}%`, width: `${(box.w / bw) * 100}%`, height: `${(box.h / bh) * 100}%` }} />
      </div>
    </div>
  );
}

function FullPage({ src, box, small }: { src: string; box?: Box; small: boolean }) {
  return (
    <div className={`relative w-full overflow-auto rounded-sm border border-line bg-white ${small ? "max-h-[300px]" : "max-h-[70vh]"}`}>
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="The page" className="block w-full" />
        {box && <span className="pointer-events-none absolute rounded-sm border-2 border-amber bg-amber/10" style={{ left: `${box.x / 10}%`, top: `${box.y / 10}%`, width: `${box.w / 10}%`, height: `${box.h / 10}%` }} />}
      </div>
    </div>
  );
}

/** Confirm the answer as read, or set the right one. */
function CellEditor({ project, v, sheet, onSaved, onSkip, autoFocus }: { project: WsProject; v: P2dVar; sheet: WsSheet; onSaved: (c: P2dCell) => void; onSkip?: () => void; autoFocus?: boolean }) {
  const cell = sheet.values[v.name];
  const start = cell?.v ?? null;
  const [multi, setMulti] = useState<number[]>(Array.isArray(start) ? start : typeof start === "number" ? [start] : []);
  const [text, setText] = useState(start === null || Array.isArray(start) ? "" : String(start));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(value: P2dCell["v"] | undefined) {
    setBusy(true);
    setError(null);
    const r = await setCellAction(project.id, sheet.id, v.name, value, true);
    setBusy(false);
    if (r?.error) setError(r.error);
    else if (r?.cell) onSaved(r.cell);
  }
  const asRead = show(start);
  const canConfirm = !(v.type === "single" && Array.isArray(start));
  return (
    <div className="flex flex-col gap-3">
      <div className="text-sm">
        <span className="text-ink-muted">Read as </span>
        <b>{v.type === "single" && typeof start === "number" ? `${start} = ${v.options?.find((o) => o.code === start)?.label ?? "?"}` : asRead}</b>
        {cell?.second !== undefined && <span className="text-ink-muted"> · second reading: <b>{show(cell.second)}</b></span>}
      </div>
      {canConfirm && (
        <button type="button" disabled={busy} autoFocus={autoFocus} onClick={() => save(undefined)} className="btn-primary justify-center">
          <Icon name="check" size={16} /> {start === null || (Array.isArray(start) && !start.length) ? "Correct: it's blank" : "Correct as read"}
        </button>
      )}
      <div className="border-t border-line pt-3">
        <span className="text-xs font-bold tracking-wide text-ink-muted uppercase">Or set the right answer</span>
        {v.type === "single" && (
          <div className="mt-2 flex flex-col gap-1.5">
            {(v.options ?? []).map((o) => (
              <button key={o.code} type="button" disabled={busy} onClick={() => save(o.code)} className={`rounded-sm border px-3 py-2 text-left text-sm transition hover:border-green ${start === o.code ? "border-green bg-green-tint" : "border-line"}`}>
                <b className="mr-2 font-mono">{o.code}</b>{o.label}
              </button>
            ))}
            <button type="button" disabled={busy} onClick={() => save(null)} className="rounded-sm border border-line px-3 py-2 text-left text-sm text-ink-muted hover:border-green">Blank / not answered</button>
          </div>
        )}
        {v.type === "multi" && (
          <div className="mt-2 flex flex-col gap-1.5">
            {(v.options ?? []).map((o) => (
              <label key={o.code} className="flex items-center gap-2 rounded-sm border border-line px-3 py-2 text-sm">
                <input type="checkbox" checked={multi.includes(o.code)} onChange={(e) => setMulti((m) => (e.target.checked ? [...m, o.code] : m.filter((x) => x !== o.code)))} />
                <b className="font-mono">{o.code}</b> {o.label}
              </label>
            ))}
            <button type="button" disabled={busy} onClick={() => save(multi)} className="btn-outline mt-1">Save these</button>
          </div>
        )}
        {(v.type === "number" || v.type === "text" || v.type === "date") && (
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); save(text.trim() === "" ? null : v.type === "number" ? Number(text) : text.trim()); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} type={v.type === "number" ? "number" : v.type === "date" ? "date" : "text"} step="any" className="field flex-1" placeholder={v.type === "text" ? "As written" : ""} />
            <button disabled={busy} className="btn-outline">Save</button>
          </form>
        )}
        {(v.type === "number" && (v.min !== undefined || v.max !== undefined)) && <p className="mt-1 text-xs text-ink-muted">Allowed: {v.min ?? "…"} to {v.max ?? "…"}</p>}
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {onSkip && <button type="button" onClick={onSkip} className="self-start text-xs font-bold text-ink-muted underline">Skip for now</button>}
    </div>
  );
}
