"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveCodebookAction } from "@/app/actions/data";
import { type P2dVar, VAR_TYPES, type VarType, safeName } from "@/lib/paperData";
import { Icon } from "../Icons";
import { imageUrl } from "./pages";
import type { WsProject } from "./Workspace";

const optText = (v: P2dVar) => (v.options ?? []).map((o) => `${o.code} = ${o.label}`).join("\n");
function parseOpts(text: string) {
  const out: { code: number; label: string }[] = [];
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  lines.forEach((l, i) => {
    const m = l.match(/^(-?\d+)\s*[=.:)-]\s*(.+)$/);
    out.push(m ? { code: Number(m[1]), label: m[2].trim() } : { code: i + 1, label: l });
  });
  return out;
}

type Row = P2dVar & { _opts: string; _skip: string };
const toRow = (v: P2dVar): Row => ({ ...v, _opts: optText(v), _skip: v.skip ? v.skip.values.join(", ") : "" });
const fromRow = (r: Row): P2dVar => {
  const { _opts, _skip, ...v } = r;
  const out: P2dVar = { ...v };
  if (v.type === "single" || v.type === "multi") out.options = parseOpts(_opts);
  else delete out.options;
  if (v.type !== "number") { delete out.min; delete out.max; }
  if (v.skip?.var) {
    const values = _skip.split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n));
    out.skip = values.length ? { var: v.skip.var, values } : undefined;
    if (!out.skip) delete out.skip;
  } else delete out.skip;
  return out;
};

export function CodebookEditor({ project, canWork }: { project: WsProject; canWork: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(project.codebook.map(toRow));
  const [per, setPer] = useState(project.pagesPerForm);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [page, setPage] = useState(1);
  const [dirty, setDirty] = useState(false);
  const locked = project.approved;
  const set = (i: number, patch: Partial<Row>) => { setDirty(true); setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r))); };
  const move = (i: number, d: -1 | 1) => { setDirty(true); setRows((rs) => { const c = [...rs]; const [x] = c.splice(i, 1); c.splice(i + d, 0, x); return c; }); };
  const remove = (i: number) => { setDirty(true); setRows((rs) => rs.filter((_, j) => j !== i)); };
  const add = (i: number) => {
    setDirty(true);
    setRows((rs) => {
      const c = [...rs];
      const taken = new Set(rs.map((r) => r.name));
      c.splice(i + 1, 0, toRow({ name: safeName("new_question", taken), label: "New question", page: rs[i]?.page ?? 1, type: "single", options: [{ code: 1, label: "Yes" }, { code: 2, label: "No" }] }));
      return c;
    });
  };

  async function save(approve: boolean) {
    if (approve && !confirm("Approve this codebook? After approval, names, types and answer codes are fixed so every form is read the same way. Labels and rules can still be edited.")) return;
    setBusy(true);
    setMsg(null);
    const r = await saveCodebookAction(project.id, rows.map(fromRow), { approve, pagesPerForm: per });
    setBusy(false);
    setMsg(r ?? null);
    if (r?.ok) {
      setDirty(false);
      router.refresh();
    }
  }

  return (
    <section className="grid gap-6 lg:grid-cols-[1.45fr_1fr]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="card flex flex-col gap-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold">Check the codebook</h2>
              <p className="mt-1 text-sm text-ink-muted">{locked ? "Approved. You can still correct labels, ranges and rules." : "Compare it with the form on the right. Fix names, codes and rules now: every form is read against this list."}</p>
            </div>
            <label className="text-sm font-bold">
              Pages per respondent
              <input type="number" min={1} max={12} value={per} disabled={locked} onChange={(e) => { setDirty(true); setPer(Math.max(1, Math.min(12, Number(e.target.value) || 1))); }} className="field mt-1 w-24" />
            </label>
          </div>
          {msg?.error && <p className="rounded-sm bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
          {msg?.ok && <p className="rounded-sm bg-green-tint p-3 text-sm text-green">{msg.ok}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-outline" disabled={busy || !dirty || !rows.length} onClick={() => save(false)}>{busy ? "Saving…" : dirty ? "Save changes" : "Saved"}</button>
            {!locked && <button type="button" className="btn-amber" disabled={busy || !canWork || !rows.length} onClick={() => save(true)}><Icon name="check" size={16} /> Approve the codebook</button>}
          </div>
          {!rows.length && <p className="rounded-sm bg-parchment p-3 text-sm text-ink-muted">No questions yet. Go back to step 1 and click <b>Build the codebook</b>, or reload this page if you just built it.</p>}
          <div className="hidden">
          </div>
        </div>
        <ol className="flex flex-col gap-3">
          {rows.map((r, i) => (
            <li key={i} className="card p-4" onFocus={() => setPage(r.page)}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-green-tint px-2 py-0.5 text-xs font-bold text-green">{i + 1}</span>
                <input aria-label="Variable name" value={r.name} disabled={locked} onChange={(e) => set(i, { name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 28) })} className="field w-40 font-mono text-sm" />
                <select aria-label="Type" value={r.type} disabled={locked} onChange={(e) => set(i, { type: e.target.value as VarType })} className="field w-40 text-sm">
                  {VAR_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
                <label className="flex items-center gap-1 text-xs font-bold text-ink-muted">p.<input type="number" min={1} max={12} value={r.page} onChange={(e) => set(i, { page: Math.max(1, Number(e.target.value) || 1) })} className="field w-16 text-sm" /></label>
                <span className="ml-auto flex gap-1">
                  <button type="button" className="px-1.5 text-ink-muted disabled:opacity-30" disabled={locked || i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
                  <button type="button" className="px-1.5 text-ink-muted disabled:opacity-30" disabled={locked || i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
                  {!locked && <button type="button" className="px-1.5 text-ink-muted" onClick={() => add(i)} aria-label="Add a question below">＋</button>}
                  {!locked && <button type="button" className="px-1.5 text-red-700" onClick={() => remove(i)} aria-label="Remove">✕</button>}
                </span>
              </div>
              <input aria-label="Question" value={r.label} onChange={(e) => set(i, { label: e.target.value })} className="field mt-2 text-sm" />
              {(r.type === "single" || r.type === "multi") && (
                <label className="mt-2 block text-xs font-bold text-ink-muted">
                  Answer codes, one per line (code = label)
                  <textarea value={r._opts} onChange={(e) => set(i, { _opts: e.target.value })} rows={Math.min(8, Math.max(2, r._opts.split("\n").length))} className="field mt-1 font-mono text-[13px]" />
                </label>
              )}
              {r.type === "number" && (
                <div className="mt-2 flex flex-wrap gap-3 text-xs font-bold text-ink-muted">
                  <label>Lowest allowed <input type="number" value={r.min ?? ""} onChange={(e) => set(i, { min: e.target.value === "" ? undefined : Number(e.target.value) })} className="field mt-1 w-28 text-sm" /></label>
                  <label>Highest allowed <input type="number" value={r.max ?? ""} onChange={(e) => set(i, { max: e.target.value === "" ? undefined : Number(e.target.value) })} className="field mt-1 w-28 text-sm" /></label>
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-bold text-ink-muted">
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!r.required} onChange={(e) => set(i, { required: e.target.checked || undefined })} /> Everyone answers</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!r.isId} onChange={(e) => setRows((rs) => { setDirty(true); return rs.map((x, j) => ({ ...x, isId: j === i ? e.target.checked || undefined : undefined })); })} /> Questionnaire ID</label>
                <span className="flex flex-wrap items-center gap-1.5">
                  Asked only if
                  <select value={r.skip?.var ?? ""} onChange={(e) => set(i, { skip: e.target.value ? { var: e.target.value, values: r.skip?.values ?? [] } : undefined })} className="field w-36 py-1 text-xs">
                    <option value="">(always asked)</option>
                    {rows.slice(0, i).filter((x) => x.type === "single" || x.type === "multi").map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
                  </select>
                  {r.skip?.var && <>is <input value={r._skip} onChange={(e) => set(i, { _skip: e.target.value })} placeholder="1, 2" className="field w-20 py-1 text-xs" /></>}
                </span>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <aside className="h-fit lg:sticky lg:top-4">
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-3 py-2 text-sm font-bold">
            The blank form
            <span className="flex gap-1">
              {project.formKeys.map((_, i) => <button key={i} type="button" onClick={() => setPage(i + 1)} className={`rounded px-2 py-0.5 text-xs ${page === i + 1 ? "bg-green text-white" : "bg-parchment"}`}>p{i + 1}</button>)}
            </span>
          </div>
          {project.formKeys[page - 1] && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl(project.id, project.formKeys[page - 1])} alt={`Questionnaire page ${page}`} className="max-h-[80vh] w-full object-contain" />
          )}
        </div>
      </aside>
    </section>
  );
}
