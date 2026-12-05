"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { buildCodebookAction, captureLinkAction, clearFormAction, removeFormPageAction, deleteProjectAction, deleteSheetAction, doubleCheckAction, dropPendingAction, readNextAction, toStatisticsAction } from "@/app/actions/data";
import { type P2dCell, type P2dVar, allFlags } from "@/lib/paperData";
import type { P2dAudit, auditSummary } from "@/server/paperData";
import { SpotCheck } from "./SpotCheck";
import { Icon } from "../Icons";
import { CodebookEditor } from "./CodebookEditor";
import { Review } from "./Review";
import { byName, imageUrl, preparePages, uploadPage } from "./pages";

export type WsProject = { id: string; title: string; pagesPerForm: number; formKeys: string[]; pendingKeys: string[]; codebook: P2dVar[]; codebookStatus: string; approved: boolean; doubleCheck: boolean; captureToken: string | null };
export type WsAudit = P2dAudit | null;
export type WsAuditSummary = ReturnType<typeof auditSummary>;
export type WsSheet = { id: string; n: number; status: string; error: string | null; pageKeys: string[]; values: Record<string, P2dCell> };

type Tab = "form" | "codebook" | "forms" | "check" | "verify" | "download";

export function Workspace({ project, sheets: initial, canWork, initialTab, audit, auditSummary }: { project: WsProject; sheets: WsSheet[]; canWork: boolean; initialTab?: string; audit: WsAudit; auditSummary: WsAuditSummary }) {
  const router = useRouter();
  const [sheets, setSheets] = useState(initial);
  const flags = useMemo(() => allFlags(project.codebook, sheets), [project.codebook, sheets]);
  const read = sheets.filter((s) => s.status === "done").length;
  const fallback: Tab = !project.formKeys.length || project.codebookStatus !== "done" ? "form" : !project.approved ? "codebook" : !sheets.length || sheets.some((s) => s.status === "pending" || s.status === "reading") ? "forms" : flags.length ? "check" : !auditSummary?.finished ? "verify" : "download";
  const [tab, setTab] = useState<Tab>((["form", "codebook", "forms", "check", "verify", "download"] as Tab[]).includes(initialTab as Tab) ? (initialTab as Tab) : fallback);
  // forms captured on a phone (or by a helper) are read in the background: keep the page up to date
  const busy = initial.some((s) => s.status === "pending" || s.status === "reading");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => router.refresh(), 8000);
    return () => clearInterval(t);
  }, [busy, router]);
  // keep the client copy in step when the server sends new data
  const sig = initial.map((s) => `${s.id}:${s.status}`).join(",");
  const [lastSig, setLastSig] = useState(sig);
  if (sig !== lastSig) {
    setLastSig(sig);
    setSheets(initial);
  }
  const tabs: { id: Tab; label: string; badge?: string; locked?: boolean }[] = [
    { id: "form", label: "1. Blank questionnaire", badge: project.formKeys.length ? `${project.formKeys.length} p` : undefined },
    { id: "codebook", label: "2. Codebook", badge: project.approved ? "approved" : project.codebook.length ? `${project.codebook.length}` : undefined, locked: !project.codebook.length },
    { id: "forms", label: "3. Filled-in forms", badge: sheets.length ? `${read}/${sheets.length} read` : undefined, locked: !project.approved },
    { id: "check", label: "4. Check answers", badge: read ? `${flags.length} to check` : undefined, locked: !read },
    { id: "verify", label: "5. Spot-check", badge: auditSummary?.finished ? `${auditSummary.pct}% matched` : auditSummary ? `${auditSummary.checked}/${auditSummary.total}` : undefined, locked: !read },
    { id: "download", label: "6. Download", locked: !read },
  ];
  return (
    <div className="flex flex-col gap-6">
      <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Steps">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={t.locked}
            onClick={() => setTab(t.id)}
            className={`-mb-px flex flex-none items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-bold whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-40 ${tab === t.id ? "border-green text-green" : "border-transparent text-ink-muted hover:text-ink"}`}
          >
            {t.label}
            {t.badge && <span className={`rounded-full px-2 py-0.5 text-[11px] ${t.id === "check" && flags.length ? "bg-amber-tint text-amber-deep" : "bg-green-tint text-green"}`}>{t.badge}</span>}
          </button>
        ))}
      </nav>
      {tab === "form" && <FormStep project={project} canWork={canWork} onNext={() => setTab("codebook")} />}
      {tab === "codebook" && <CodebookEditor key={`${project.codebook.map((v) => v.name).join(",")}:${project.pagesPerForm}:${project.approved}`} project={project} canWork={canWork} />}
      {tab === "forms" && <FormsStep project={project} sheets={sheets} canWork={canWork} onCheck={() => setTab("check")} />}
      {tab === "check" && <Review project={project} sheets={sheets} setSheets={setSheets} flags={flags} onDone={() => setTab("download")} />}
      {tab === "verify" && <SpotCheck key={audit?.startedAt ?? "none"} project={project} sheets={sheets} setSheets={setSheets} audit={audit} summary={auditSummary} onDone={() => setTab("download")} />}
      {tab === "download" && <DownloadStep project={project} flags={flags.length} read={read} summary={auditSummary} />}
      <DangerZone id={project.id} />
    </div>
  );
}

// ───────── 1. the blank questionnaire ─────────

function FormStep({ project, canWork, onNext }: { project: WsProject; canWork: boolean; onNext: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const locked = project.approved;
  // after building, switch to the codebook once the refreshed project actually has it
  const [waiting, setWaiting] = useState(false);
  const built = project.codebook.map((v) => v.name).join(",");
  const [builtBefore] = useState(built);
  useEffect(() => {
    if (waiting && built && built !== builtBefore) onNext();
  }, [waiting, built, builtBefore, onNext]);

  async function add(files: File[]) {
    setMsg(null);
    let n = 0;
    for await (const pg of preparePages([...files].sort(byName))) {
      if ("error" in pg) {
        setMsg({ error: `${pg.label}: ${pg.error}` });
        continue;
      }
      setBusy(`Adding ${pg.label}…`);
      const r = await uploadPage(project.id, "form", pg.blob);
      if (r.error) {
        setMsg({ error: r.error });
        break;
      }
      n++;
    }
    setBusy(null);
    if (n) router.refresh();
  }
  async function build() {
    setBusy("Reading the questionnaire and building the codebook… this takes up to a minute.");
    setMsg(null);
    const r = await buildCodebookAction(project.id);
    setBusy(null);
    setMsg(r ?? null);
    if (r?.ok) {
      router.refresh();
      setWaiting(true);
    }
  }
  async function removePage(key: string, n: number) {
    if (!confirm(`Remove page ${n}? Use this for pages that aren't part of the questionnaire, like an interview guide.`)) return;
    const r = await removeFormPageAction(project.id, key);
    setMsg(r ?? null);
    router.refresh();
  }
  async function clear() {
    if (!confirm("Remove the questionnaire pages and the codebook, and start this step again?")) return;
    await clearFormAction(project.id);
    router.refresh();
  }
  return (
    <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="card flex flex-col gap-4 p-6">
        <div>
          <h2 className="text-xl font-extrabold">Add the blank questionnaire</h2>
          <p className="mt-1 text-sm text-ink-muted">A clean, unfilled copy: every page, in order. A PDF of the form you printed is best; clear photos work too. If the PDF also has an interview guide or consent form, remove those pages here.</p>
        </div>
        {!locked && (
          <Drop disabled={!canWork || !!busy} onFiles={add} input={input} label="Drop the questionnaire pages or a PDF here, or click to choose" />
        )}
        {project.formKeys.length > 0 && (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {project.formKeys.map((k, i) => (
              <div key={k} className="overflow-hidden rounded-sm border border-line bg-white">
                <a href={imageUrl(project.id, k)} target="_blank" rel="noreferrer" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageUrl(project.id, k)} alt={`Page ${i + 1}`} className="aspect-[3/4] w-full object-cover object-top" loading="lazy" />
                </a>
                <span className="flex items-center justify-between px-2 py-1 text-xs font-bold">
                  Page {i + 1}
                  {!locked && (
                    <button type="button" className="text-ink-muted hover:text-red-700" disabled={!!busy} onClick={() => removePage(k, i + 1)} aria-label={`Remove page ${i + 1}`}>Remove</button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
        {busy && <p className="flex items-center gap-2 rounded-sm bg-green-tint p-3 text-sm text-green"><Spinner /> {busy}</p>}
        {msg?.error && <p className="rounded-sm bg-red-50 p-3 text-sm text-red-700">{msg.error}</p>}
        {msg?.ok && <p className="rounded-sm bg-green-tint p-3 text-sm text-green">{msg.ok}</p>}
        {!locked && project.formKeys.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn-amber" disabled={!canWork || !!busy} onClick={build}>
              <Icon name="spark" size={16} /> {project.codebookStatus === "done" ? "Build the codebook again" : "Build the codebook"}
            </button>
            {project.codebookStatus === "done" && <button type="button" className="btn-outline" onClick={onNext}>Check the codebook →</button>}
            <button type="button" className="text-sm font-bold text-ink-muted underline" disabled={!!busy} onClick={clear}>Start again</button>
          </div>
        )}
        {locked && <p className="text-sm text-ink-muted">The codebook is approved, so the questionnaire is locked. For a different questionnaire, start a new project.</p>}
      </div>
      <Tips
        title="Before you start"
        items={[
          "Use the exact version that was printed for fieldwork, so the pages match the filled-in forms.",
          "Every page counts, including a cover page with a questionnaire number. The number of pages here is how many pages make one respondent.",
          "Codes printed next to options (1 = Yes, 2 = No) are kept. Where there are none, options are numbered 1, 2, 3 in order; you can change them before approving.",
        ]}
      />
    </section>
  );
}

// ───────── 3. the filled-in forms ─────────

function FormsStep({ project, sheets, canWork, onCheck }: { project: WsProject; sheets: WsSheet[]; canWork: boolean; onCheck: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const pending = sheets.filter((s) => s.status === "pending").length;
  const reading = sheets.filter((s) => s.status === "reading").length;
  const failed = sheets.filter((s) => s.status === "failed");

  async function add(files: File[]) {
    setErrors([]);
    setMsg(null);
    let pages = 0;
    let forms = 0;
    for await (const pg of preparePages([...files].sort(byName))) {
      if ("error" in pg) {
        setErrors((e) => [...e, `${pg.label}: ${pg.error}`]);
        continue;
      }
      setBusy(`Uploading page ${pages + 1}: ${pg.label}`);
      const r = await uploadPage(project.id, "sheet", pg.blob);
      if (r.error) {
        setErrors((e) => [...e, `${pg.label}: ${r.error}`]);
        break;
      }
      pages++;
      if (r.formAdded) forms++;
    }
    setBusy(null);
    setMsg(`Added ${pages} page${pages === 1 ? "" : "s"}: ${forms} complete form${forms === 1 ? "" : "s"}.`);
    router.refresh();
  }
  async function readAll(sheetId?: string) {
    stop.current = false;
    setErrors([]);
    for (let i = 0; i < 2000 && !stop.current; i++) {
      setBusy(sheetId ? "Reading that form again…" : `Reading forms… ${i ? `${i} done` : ""}`);
      const r = await readNextAction(project.id, sheetId);
      if (!r || r.error) {
        if (r?.error) setErrors([r.error]);
        break;
      }
      setBusy(`Reading forms… ${r.done} of ${r.total} read${r.failed ? `, ${r.failed} failed` : ""}`);
      if (r.finished) break;
    }
    setBusy(null);
    start(() => router.refresh());
  }
  async function toggleDouble(on: boolean) {
    await doubleCheckAction(project.id, on);
    router.refresh();
  }
  async function removeSheet(id: string, n: number) {
    if (!confirm(`Remove form ${n} and its answers?`)) return;
    await deleteSheetAction(project.id, id);
    router.refresh();
  }
  async function dropWaiting() {
    await dropPendingAction(project.id);
    router.refresh();
  }
  return (
    <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="card flex flex-col gap-4 p-6">
          <div>
            <h2 className="text-xl font-extrabold">Add the filled-in forms</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Every <b>{project.pagesPerForm} page{project.pagesPerForm === 1 ? "" : "s"}</b> make one respondent, in the order you add them. Add a whole stack at once: photos or PDFs, named or sorted in page order.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <a href={`/tools/data/${project.id}/capture`} className={`btn-amber justify-center ${!canWork ? "pointer-events-none opacity-50" : ""}`}><Icon name="camera" size={17} /> Photograph forms with this phone</a>
            <HelperLink project={project} canWork={canWork} />
          </div>
          <Drop disabled={!canWork || !!busy} onFiles={add} input={input} label="Or drop photos or scanned PDFs here (a whole stack at once)" multiple />
          {project.pendingKeys.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 rounded-sm bg-amber-tint p-3 text-sm text-amber-deep">
              {project.pendingKeys.length} page{project.pendingKeys.length === 1 ? " is" : "s are"} waiting for the rest of a form ({project.pagesPerForm} pages each).
              <button type="button" className="font-bold underline" onClick={dropWaiting}>Remove {project.pendingKeys.length === 1 ? "it" : "them"}</button>
            </p>
          )}
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" className="mt-1" defaultChecked={project.doubleCheck} onChange={(e) => toggleDouble(e.target.checked)} />
            <span>
              <b>Read every form twice</b> and flag any answer where the two readings differ. Most accurate; uses twice the pages from your allowance.
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            {reading > 0 && !busy && <span className="flex items-center gap-2 text-sm text-green"><Spinner /> Reading {reading} form{reading === 1 ? "" : "s"} in the background…</span>}
            <button type="button" className="btn-outline" disabled={!canWork || !!busy || pending === 0} onClick={() => readAll()}>
              <Icon name="spark" size={16} /> {pending ? `Read ${pending} waiting form${pending === 1 ? "" : "s"} now` : "All forms are read"}
            </button>
            {busy?.startsWith("Reading") && <button type="button" className="text-sm font-bold text-ink-muted underline" onClick={() => (stop.current = true)}>Pause</button>}
            {sheets.some((s) => s.status === "done") && <button type="button" className="btn-outline" onClick={onCheck}>Check answers →</button>}
          </div>
          {busy && <p className="flex items-center gap-2 rounded-sm bg-green-tint p-3 text-sm text-green"><Spinner /> {busy}</p>}
          {msg && !busy && <p className="rounded-sm bg-green-tint p-3 text-sm text-green">{msg}</p>}
          {errors.map((e) => <p key={e} className="rounded-sm bg-red-50 p-3 text-sm text-red-700">{e}</p>)}
        </div>
        {sheets.length > 0 && (
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-parchment text-left text-xs tracking-wide text-ink-muted uppercase">
                <tr><th className="px-4 py-2">Form</th><th className="px-4 py-2">Pages</th><th className="px-4 py-2">Status</th><th className="px-4 py-2" /></tr>
              </thead>
              <tbody>
                {sheets.map((s) => (
                  <tr key={s.id} className="border-t border-line">
                    <td className="px-4 py-2 font-bold">{s.n}</td>
                    <td className="px-4 py-2">
                      <span className="flex gap-1">
                        {s.pageKeys.map((k, i) => <a key={k} href={imageUrl(project.id, k)} target="_blank" rel="noreferrer" className="rounded bg-parchment px-1.5 text-xs font-bold no-underline">p{i + 1}</a>)}
                      </span>
                    </td>
                    <td className="px-4 py-2">{s.status === "done" ? <span className="text-green">Read</span> : s.status === "failed" ? <span className="text-red-700">{s.error ?? "Failed"}</span> : s.status === "reading" ? <span className="text-green">Reading…</span> : <span className="text-ink-muted">Waiting</span>}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      {s.status !== "pending" && <button type="button" className="mr-3 text-xs font-bold text-green underline" disabled={!canWork || !!busy} onClick={() => readAll(s.id)}>Read again</button>}
                      <button type="button" className="text-xs font-bold text-ink-muted underline" onClick={() => removeSheet(s.id, s.n)}>Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {failed.length > 0 && <p className="border-t border-line px-4 py-2 text-xs text-ink-muted">A form that failed can be read again; if it keeps failing, photograph its pages again and add them as a new form.</p>}
          </div>
        )}
      </div>
      <Tips
        title="For accurate reading"
        items={[
          "Photograph each page flat, from straight above, in good light, with the whole page in the frame.",
          "Keep the pages of each respondent together and in order. If a page is missing, the next form shifts: check the forms list after uploading.",
          "Scanned PDFs (one per respondent or one for the whole stack) work best of all.",
          "Answers are read exactly as marked. Unclear marks, two ticks, crossed-out answers and impossible values are flagged for you, never guessed.",
        ]}
      />
    </section>
  );
}

function HelperLink({ project, canWork }: { project: WsProject; canWork: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = project.captureToken && typeof window !== "undefined" ? `${window.location.origin}/capture/${project.captureToken}` : null;
  async function set(on: boolean) {
    setBusy(true);
    setError(null);
    const r = await captureLinkAction(project.id, on);
    setBusy(false);
    if (r?.error) setError(r.error);
    router.refresh();
  }
  return (
    <div className="relative">
      <button type="button" className="btn-outline w-full justify-center" onClick={() => setOpen((o) => !o)}><Icon name="globe" size={16} /> Send a capture link to a helper</button>
      {open && (
        <div className="absolute right-0 left-0 z-20 mt-2 flex flex-col gap-2 rounded-md border border-line bg-white p-4 text-sm shadow-xl sm:left-auto sm:w-[360px]">
          <p className="text-ink-muted">A research assistant opens the link on their phone and photographs the forms. No account needed, and they can&apos;t see any answers. Reading uses your allowance.</p>
          {url ? (
            <>
              <input readOnly value={url} className="field font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-primary" onClick={async () => { await navigator.clipboard.writeText(url); setCopied(true); }}>{copied ? "Copied ✓" : "Copy link"}</button>
                <a className="btn-outline" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Please photograph the questionnaires for "${project.title}" here: ${url}`)}`}>WhatsApp</a>
                <button type="button" className="text-xs font-bold text-red-700 underline" disabled={busy} onClick={() => set(false)}>Switch the link off</button>
              </div>
            </>
          ) : (
            <button type="button" className="btn-amber" disabled={busy || !canWork} onClick={() => set(true)}>{busy ? "Creating…" : "Create the link"}</button>
          )}
          {error && <p className="text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}

// ───────── 6. download ─────────

function DownloadStep({ project, flags, read, summary }: { project: WsProject; flags: number; read: number; summary: WsAuditSummary }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const href = (fmt: string) => `/api/data/${project.id}/export?fmt=${fmt}`;
  return (
    <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="card flex flex-col gap-4 p-6">
        <h2 className="text-xl font-extrabold">Your dataset</h2>
        <p className="text-sm text-ink-muted">
          {read} form{read === 1 ? "" : "s"} · {project.codebook.length} questions. Every row starts with <code>form_no</code>, so any value can be traced back to its paper. Several-choice questions become one 0/1 column per option.
        </p>
        {flags > 0 && <p className="rounded-sm bg-amber-tint p-3 text-sm text-amber-deep"><b>{flags} answer{flags === 1 ? " still needs" : "s still need"} checking.</b> You can download now, but impossible values are left empty until you fix them.</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <a className="btn-primary" href={href("xlsx")}><Icon name="download" size={16} /> Excel (.xlsx)</a>
          <a className="btn-primary" href={href("dta")}><Icon name="download" size={16} /> Stata (.dta)</a>
          <a className="btn-primary" href={href("sav")}><Icon name="download" size={16} /> SPSS (.sav)</a>
          <a className="btn-outline" href={href("csv")}><Icon name="download" size={16} /> CSV</a>
        </div>
        <a className="text-sm font-bold text-green" href={href("codebook")}>Download the codebook (CSV) →</a>
        {summary?.sentence ? (
          <div className="rounded-sm bg-green-tint p-3 text-sm text-green">
            <b>Spot-check:</b> {summary.sentence}
            <a className="mt-1 block font-bold" href={href("spotcheck")}>Download the spot-check report (CSV) →</a>
          </div>
        ) : (
          <p className="rounded-sm bg-parchment p-3 text-sm text-ink-muted">Tip: do the <b>spot-check</b> (step 5) before you analyse. It gives you an accuracy figure you can report in your methods.</p>
        )}
        <div className="mt-2 border-t border-line pt-4">
          <h3 className="font-bold">Analyse it right away</h3>
          <p className="mt-1 text-sm text-ink-muted">Open the dataset, with all its labels, in the Statistics Assistant.</p>
          <button
            type="button"
            className="btn-amber mt-3"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              const r = await toStatisticsAction(project.id);
              if (r?.error) setError(r.error);
              setBusy(false);
            }}
          >
            {busy ? "Opening…" : "Open in the Statistics Assistant"}
          </button>
          {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
        </div>
      </div>
      <Tips
        title="What's in the files"
        items={[
          "Excel: the data with codes, the same data with labels, and the codebook, on three sheets.",
          "Stata and SPSS: variable labels (the questions) and value labels (the answer options) are included.",
          "Blank answers are missing values. A several-choice question with nothing ticked is missing too, not 'No'.",
        ]}
      />
    </section>
  );
}

// ───────── shared ─────────

function DangerZone({ id }: { id: string }) {
  return (
    <details className="mt-6 text-sm">
      <summary className="cursor-pointer font-bold text-ink-muted">Delete this project</summary>
      <div className="mt-2 flex flex-wrap items-center gap-3 rounded-sm border border-red-200 bg-red-50 p-3 text-red-800">
        Deletes the questionnaire, every page image and all answers. This can&apos;t be undone.
        <button type="button" className="rounded-sm bg-red-700 px-3 py-1.5 font-bold text-white" onClick={async () => { if (confirm("Delete this project and all its forms for good?")) await deleteProjectAction(id); }}>Delete project</button>
      </div>
    </details>
  );
}

function Drop({ onFiles, input, label, disabled, multiple = true }: { onFiles: (f: File[]) => void; input: React.RefObject<HTMLInputElement | null>; label: string; disabled?: boolean; multiple?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-disabled={disabled}
      onClick={() => !disabled && input.current?.click()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !disabled && input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) onFiles([...e.dataTransfer.files]); }}
      className={`flex cursor-pointer flex-col items-center gap-2 rounded-md border-2 border-dashed p-8 text-center text-sm transition ${over ? "border-green bg-green-tint" : "border-line bg-parchment/40 hover:border-green"} ${disabled ? "pointer-events-none opacity-50" : ""}`}
    >
      <Icon name="upload" size={26} className="text-green" />
      <span className="font-bold">{label}</span>
      <span className="text-xs text-ink-muted">JPG, PNG, WebP or PDF</span>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf,.jpg,.jpeg,.png,.webp" multiple={multiple} className="hidden" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) onFiles(f); }} />
    </div>
  );
}

export function Tips({ title, items }: { title: string; items: string[] }) {
  return (
    <aside className="h-fit rounded-md bg-parchment p-5">
      <h3 className="font-bold">{title}</h3>
      <ul className="mt-2 space-y-2 text-sm text-ink-muted">
        {items.map((t) => <li key={t} className="flex gap-2"><Icon name="check" size={15} className="mt-0.5 flex-none text-green" /> {t}</li>)}
      </ul>
    </aside>
  );
}

export function Spinner() {
  return <span className="inline-block size-4 flex-none animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />;
}
