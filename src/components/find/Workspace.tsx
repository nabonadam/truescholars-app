"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { continueAction, deleteSearchAction, findStatusAction, proposePlanAction, requestPaperAction, savePlanAction } from "@/app/actions/find";
import type { FindPlan, Paper, Project } from "@/server/find";
import { Icon } from "../Icons";
import { ListenButton } from "../listen/ListenButton";
import { XrayButton } from "../xray/XrayButton";
import { MapFromSearch } from "../map/NewMap";
import { AddYourOwn } from "../connector/AddYourOwn";

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function Workspace({ initial, papers: initialPapers, mapId }: { initial: Project; papers: Paper[]; mapId?: string }) {
  const [p, setP] = useState(initial);
  const [papers, setPapers] = useState(initialPapers);
  const running = p.planApproved && !["done", "failed"].includes(p.stage) && !p.error;

  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      const s = await findStatusAction(p.id);
      if (s) {
        setP(s.project);
        setPapers(s.papers);
      }
    }, 5000);
    return () => clearInterval(t);
  }, [running, p.id]);

  const refresh = async () => {
    const s = await findStatusAction(p.id);
    if (s) {
      setP(s.project);
      setPapers(s.papers);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="card p-5">
        <span className="eyebrow">Research question</span>
        <p className="mt-1 text-lg font-bold">{p.question}</p>
        <p className="mt-1 text-sm text-ink-muted">Papers wanted: {p.target}</p>
      </div>
      {!p.planApproved ? <PlanEditor p={p} onDone={refresh} /> : <Progress p={p} onDone={refresh} />}
      {((p.planApproved && papers.some((x) => x.verdict || x.file === "closed")) || papers.some(addedByYou)) && <Results p={p} papers={papers} onChange={refresh} mapId={mapId} />}
      <AddYourOwn projectId={p.id} onAdded={refresh} />
      <form action={() => deleteSearchAction(p.id)} onSubmit={(e) => { if (!confirm("Delete this search and its downloaded papers?")) e.preventDefault(); }}>
        <button className="text-sm font-bold text-red-700 hover:underline">Delete this search</button>
      </form>
    </div>
  );
}

function PlanEditor({ p, onDone }: { p: Project; onDone: () => Promise<void> }) {
  const plan = p.plan ?? { queries: [], keywords: [], include: [], exclude: [] };
  const [queries, setQueries] = useState(plan.queries.join("\n"));
  const [keywords, setKeywords] = useState(plan.keywords.join(", "));
  const [from, setFrom] = useState(plan.yearFrom ? String(plan.yearFrom) : "");
  const [to, setTo] = useState(plan.yearTo ? String(plan.yearTo) : "");
  const [include, setInclude] = useState(plan.include.join("\n"));
  const [exclude, setExclude] = useState(plan.exclude.join("\n"));
  const [target, setTarget] = useState(p.target);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    const pl = p.plan;
    if (!pl) return;
    setQueries(pl.queries.join("\n"));
    setKeywords(pl.keywords.join(", "));
    setFrom(pl.yearFrom ? String(pl.yearFrom) : "");
    setTo(pl.yearTo ? String(pl.yearTo) : "");
    setInclude(pl.include.join("\n"));
    setExclude(pl.exclude.join("\n"));
  }, [p.plan]);

  const current = (): FindPlan => ({ queries: lines(queries), keywords: keywords.split(",").map((k) => k.trim()).filter(Boolean), yearFrom: Number(from) || undefined, yearTo: Number(to) || undefined, include: lines(include), exclude: lines(exclude) });
  const save = (approve: boolean) =>
    start(async () => {
      setMsg(null);
      const r = await savePlanAction(p.id, current(), target, approve);
      if (r?.error) setMsg(r.error);
      await onDone();
    });
  const suggest = () =>
    start(async () => {
      setMsg(null);
      const r = await proposePlanAction(p.id);
      if (r?.error) setMsg(r.error);
      await onDone();
    });

  return (
    <div className="card flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-xl font-extrabold">Check the search plan</h2>
        <p className="text-sm text-ink-muted">Edit anything, then start. The search runs on OpenAlex and Europe PMC (which includes PubMed), and only legal open-access copies are downloaded.</p>
      </div>
      {!p.plan && (
        <div className="rounded-sm bg-parchment p-3 text-sm">
          No plan yet. <button onClick={suggest} disabled={busy} className="font-bold text-green underline">{busy ? "Suggesting…" : "Suggest a plan"}</button> or write your own below.
        </div>
      )}
      <div>
        <label className="label" htmlFor="q">Searches (one per line)</label>
        <textarea id="q" rows={4} value={queries} onChange={(e) => setQueries(e.target.value)} className="field font-mono text-sm" />
        <p className="mt-1 text-[12.5px] text-ink-muted">Short searches of 3 to 8 words find more papers. Put phrases in quotes, e.g. &quot;climate change&quot; migration Ghana.</p>
      </div>
      <div>
        <label className="label" htmlFor="k">Key concepts and synonyms</label>
        <input id="k" value={keywords} onChange={(e) => setKeywords(e.target.value)} className="field" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="yf">From year</label>
          <input id="yf" type="number" value={from} onChange={(e) => setFrom(e.target.value)} className="field" placeholder="Any" />
        </div>
        <div>
          <label className="label" htmlFor="yt">To year</label>
          <input id="yt" type="number" value={to} onChange={(e) => setTo(e.target.value)} className="field" placeholder="Now" />
        </div>
        <div>
          <label className="label" htmlFor="n">Papers wanted (1–50)</label>
          <input id="n" type="number" min={1} max={50} value={target} onChange={(e) => setTarget(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} className="field" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="inc">Include papers that… (one per line)</label>
          <textarea id="inc" rows={4} value={include} onChange={(e) => setInclude(e.target.value)} className="field text-sm" />
        </div>
        <div>
          <label className="label" htmlFor="exc">Exclude papers that… (one per line)</label>
          <textarea id="exc" rows={4} value={exclude} onChange={(e) => setExclude(e.target.value)} className="field text-sm" />
        </div>
      </div>
      {msg && <p className="text-sm text-red-700">{msg}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => save(true)} disabled={busy || !lines(queries).length} className="btn-amber">{busy ? "Working…" : `Find ${target} paper${target === 1 ? "" : "s"}`}</button>
        <button onClick={() => save(false)} disabled={busy} className="btn-outline">Save for later</button>
        {p.plan && <button onClick={suggest} disabled={busy} className="text-sm font-bold text-green">Suggest again</button>}
      </div>
    </div>
  );
}

const STAGES = [
  { key: "search", label: "Searching OpenAlex and PubMed" },
  { key: "screen", label: "Screening titles and abstracts" },
  { key: "read", label: "Downloading and reading full papers" },
  { key: "done", label: "Done" },
] as const;

function Progress({ p, onDone }: { p: Project; onDone: () => Promise<void> }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [more, setMore] = useState(Math.min(50, p.target + 10));
  const g = p.progress;
  const at = STAGES.findIndex((s) => s.key === p.stage);
  const go = (target?: number) =>
    start(async () => {
      setMsg(null);
      const r = await continueAction(p.id, target);
      if (r?.error) setMsg(r.error);
      await onDone();
    });
  return (
    <div className="card p-6">
      <ol className="grid gap-2 sm:grid-cols-4">
        {STAGES.map((s, i) => {
          const done = p.stage === "done" || i < at;
          const now = i === at && p.stage !== "done";
          return (
            <li key={s.key} className={`rounded-sm border p-3 text-sm ${done ? "border-green bg-green-tint text-green" : now ? "border-amber bg-amber-tint" : "border-line text-ink-muted"}`}>
              <span className="font-bold">{done ? "✓ " : now && !p.error ? "… " : ""}{s.label}</span>
            </li>
          );
        })}
      </ol>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {g.found !== undefined && <span><b className="tabular-nums">{g.found}</b> found</span>}
        {g.screened !== undefined && <span><b className="tabular-nums">{g.kept ?? 0}</b> of {g.screened} screened look relevant</span>}
        {g.downloaded !== undefined && <span><b className="tabular-nums">{g.downloaded}</b> PDFs read in full</span>}
        {g.included !== undefined && <span className="text-green"><b className="tabular-nums">{g.included}</b> of {p.target} included</span>}
        {!!g.closed && <span><b className="tabular-nums">{g.closed}</b> had no free copy</span>}
        {!!g.requested && <span className="text-amber-deep"><b className="tabular-nums">{g.requested}</b> being retrieved by our team</span>}
      </div>
      {g.note && p.stage !== "done" && !p.error && <p className="mt-3 text-sm font-bold text-amber-deep">{g.note}…</p>}
      {p.stage !== "done" && !p.error && p.stage !== "failed" && <p className="mt-3 text-[13px] text-ink-muted">This takes a few minutes. You can leave this page: we&apos;ll notify you when your papers are ready.</p>}
      {(p.error || p.stage === "failed") && (
        <div className="mt-4 rounded-sm bg-amber-tint p-3 text-sm">
          <p>{p.error}</p>
          {p.stage !== "failed" ? (
            <button onClick={() => go()} disabled={busy} className="btn-primary mt-2 min-h-10 px-4 text-sm">{busy ? "Starting…" : "Continue"}</button>
          ) : null}
        </div>
      )}
      {p.stage === "done" && (g.included ?? 0) < p.target && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-sm bg-parchment p-3 text-sm">
          <span>Found {g.included ?? 0} of the {p.target} papers you wanted.</span>
          <button onClick={() => go()} disabled={busy} className="btn-primary min-h-9 px-4 text-sm">{busy ? "Starting…" : "Keep searching"}</button>
          <span className="text-ink-muted">Searches more widely and tries every free copy again.</span>
        </div>
      )}
      {p.stage === "done" && p.target < 50 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span>Need more?</span>
          <input type="number" min={p.target + 1} max={50} value={more} onChange={(e) => setMore(Number(e.target.value))} className="field w-20 py-1.5 text-center" />
          <button onClick={() => go(more)} disabled={busy} className="btn-outline min-h-9 px-3 text-sm">{busy ? "Starting…" : "Find more papers"}</button>
        </div>
      )}
      {msg && <p className="mt-2 text-sm text-red-700">{msg}</p>}
    </div>
  );
}

function Results({ p, papers, onChange, mapId }: { p: Project; papers: Paper[]; onChange: () => Promise<void>; mapId?: string }) {
  const inc = papers.filter((x) => x.verdict === "include");
  const maybe = papers.filter((x) => x.verdict === "maybe");
  const manual = papers.filter((x) => !x.pdfKey && x.manual);
  const closed = papers.filter((x) => x.file === "closed" && !x.manual);
  const out = papers.filter((x) => x.verdict === "exclude");
  const yours = papers.filter((x) => addedByYou(x) && !x.verdict && !x.manual && x.file !== "closed");
  const base = `/api/find/${p.id}/download`;
  return (
    <div className="flex flex-col gap-6">
      <div className="card flex flex-wrap items-center gap-3 p-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-extrabold">Your papers</h2>
          <p className="text-sm text-ink-muted">The folder holds every included and possibly relevant PDF, a spreadsheet with each paper&apos;s breakdown, and a references file for Zotero, Mendeley or EndNote.</p>
        </div>
        <a href={`${base}?what=zip`} className="btn-amber"><Icon name="download" size={16} /> Download the folder</a>
        <a href={`${base}?what=csv`} className="btn-outline min-h-10 px-4 text-sm">Spreadsheet</a>
        <a href={`${base}?what=ris`} className="btn-outline min-h-10 px-4 text-sm">References (.ris)</a>
      </div>
      <div className="card flex flex-wrap items-center gap-3 border-green/40 bg-green-tint p-4">
        <div className="min-w-0 flex-1 text-sm">
          <b>See your papers on a Research Map.</b> Themes, the classics they all cite, the newest work building on them, and what your search is missing.
        </div>
        <MapFromSearch projectId={p.id} has={mapId} />
      </div>
      <Group title="Added by you" note={p.plan && p.planApproved ? "Papers you picked. Each free copy is downloaded and read against your criteria; refresh in a minute to see the verdicts." : "Papers you picked. Each free copy is downloaded so you can open, listen to or X-ray it."} list={yours} p={p} onChange={onChange} />
      <Group title="Included" note="Read in full: these meet your criteria." list={inc} p={p} onChange={onChange} />
      <Group title="Possibly relevant" note="Partly meet your criteria, or couldn't be read as text. Worth a look." list={maybe} p={p} onChange={onChange} />
      <Group title="Being retrieved by our team" note="No free copy exists online. Our team is getting these for you; you'll be notified when each one arrives." list={manual} p={p} onChange={onChange} />
      <Group title="Relevant, but no free copy" note="These look relevant from the abstract. Ask us to retrieve any you need." list={closed} p={p} onChange={onChange} canRequest />
      {out.length > 0 && (
        <details className="card p-5">
          <summary className="cursor-pointer font-bold">Excluded after reading ({out.length})</summary>
          <div className="mt-3 flex flex-col gap-3">{out.map((x) => <PaperCard key={x.id} x={x} p={p} onChange={onChange} />)}</div>
        </details>
      )}
    </div>
  );
}

/** Papers the person picked (Google Scholar through the Connector, a journal page, or a reference file). */
const addedByYou = (x: Paper) => /^You added this/.test(x.screenReason ?? "");

function Group({ title, note, list, p, onChange, canRequest }: { title: string; note: string; list: Paper[]; p: Project; onChange: () => Promise<void>; canRequest?: boolean }) {
  if (!list.length) return null;
  return (
    <section>
      <h3 className="text-lg font-extrabold">{title} <span className="text-ink-muted">({list.length})</span></h3>
      <p className="mb-3 text-sm text-ink-muted">{note}</p>
      <div className="flex flex-col gap-3">{list.map((x) => <PaperCard key={x.id} x={x} p={p} onChange={onChange} canRequest={canRequest} />)}</div>
    </section>
  );
}

const VERDICT = { include: ["Included", "bg-green text-white"], maybe: ["Possibly relevant", "bg-amber text-ink"], exclude: ["Excluded", "bg-line text-ink-muted"] } as const;

function PaperCard({ x, p, onChange, canRequest }: { x: Paper; p: Project; onChange: () => Promise<void>; canRequest?: boolean }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const b = x.breakdown;
  const who = x.authors.length > 3 ? `${x.authors.slice(0, 3).join(", ")} et al.` : x.authors.join(", ");
  const v = x.verdict ? VERDICT[x.verdict as keyof typeof VERDICT] : null;
  const rows: [string, string | undefined][] = b ? [["Aim", b.aim], ["Design", b.design], ["Sample", b.sample], ["Setting", b.setting], ["Findings", b.findings], ["Relevance to your question", b.relevance], ["Limitations", b.limitations]] : [];
  return (
    <article className="rounded-sm border border-line bg-white p-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="font-bold leading-snug">{x.title}</h4>
          <p className="text-[13px] text-ink-muted">{who || "Unknown authors"} · {x.year ?? "n.d."}{x.venue ? ` · ${x.venue}` : ""}{x.pages ? ` · ${x.pages} pages` : ""}</p>
        </div>
        {v && <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${v[1]}`}>{v[0]}</span>}
        {x.manual === "requested" && <span className="rounded-full bg-amber-tint px-2.5 py-0.5 text-xs font-bold text-amber-deep">Being retrieved</span>}
        {x.manual === "unavailable" && <span className="rounded-full bg-line px-2.5 py-0.5 text-xs font-bold text-ink-muted">Couldn&apos;t be retrieved</span>}
      </div>
      <p className="mt-2 text-[14.5px]">{b?.reason ?? x.screenReason}</p>
      {x.manual === "unavailable" && x.manualNote && <p className="mt-1 text-[13px] text-ink-muted">Our team: {x.manualNote}</p>}
      {rows.some(([, t]) => t) && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-bold text-green">Breakdown</summary>
          <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-[14px] sm:grid-cols-[170px_1fr]">
            {rows.filter(([, t]) => t).map(([k, t]) => (
              <div key={k} className="contents">
                <dt className="font-bold text-ink-muted">{k}</dt>
                <dd>{t}</dd>
              </div>
            ))}
          </dl>
          {b?.quote && (
            <blockquote className="mt-3 border-l-4 border-amber bg-parchment px-3 py-2 text-[14px] italic">
              &ldquo;{b.quote}&rdquo;{b.page ? <span className="not-italic text-ink-muted"> (p. {b.page})</span> : null}
            </blockquote>
          )}
        </details>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        {x.pdfKey && <a href={`/api/find/${p.id}/download?what=pdf&paper=${x.id}`} target="_blank" rel="noreferrer" className="font-bold text-green">Open the PDF</a>}
        {x.pdfKey && <ListenButton source="find" projectId={p.id} paperId={x.id} />}
        {x.pdfKey && <XrayButton source="find" paperId={x.id} parentId={p.id} />}
        {x.doi && <Link href={`https://doi.org/${x.doi}`} target="_blank" rel="noreferrer" className="text-ink-muted underline">doi.org/{x.doi}</Link>}
        {canRequest && !x.manual && (
          <button
            disabled={busy}
            onClick={() =>
              start(async () => {
                const r = await requestPaperAction(p.id, x.id);
                if (r?.error) setMsg(r.error);
                await onChange();
              })
            }
            className="btn-outline min-h-9 px-3 text-sm"
          >
            {busy ? "Asking…" : "Ask our team to retrieve it"}
          </button>
        )}
        {msg && <span className="text-red-700">{msg}</span>}
      </div>
    </article>
  );
}
