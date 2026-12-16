"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Chart, Evidence, Point, Quote, Stage, Xray, XrayData } from "@/server/xray";
import { deleteXrayAction, retryXrayAction, xrayListenAction, xrayMapAction, xrayStatusAction } from "@/app/actions/xray";
import { Icon, type IconName } from "../Icons";
import type { Level, LevelText } from "@/server/xrayExtras";
import { BriefingBar, CiteSection, LevelSlider, MethodSection, ShareCard, VivaSection } from "./XrayExtras";

type Src = { label: string; quote: Quote };
type Open = (s: Src) => void;

const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "cite", label: "Cite it" },
  { id: "argument", label: "Argument" },
  { id: "design", label: "Design" },
  { id: "method", label: "Method" },
  { id: "results", label: "Results" },
  { id: "quality", label: "Quality" },
  { id: "words", label: "Words" },
  { id: "quiz", label: "Quiz" },
  { id: "viva", label: "Viva" },
] as const;

export function XrayView({ initial, canListen, canMap, canRerun, audioOn, admin }: { initial: Xray; canListen: boolean; canMap: boolean; canRerun: boolean; audioOn: boolean; admin?: boolean }) {
  const x = initial;
  if (x.status === "reading") return <Reading id={x.id} stage={x.stage} />;
  if (x.status === "failed" || !x.data) return <Failed id={x.id} error={x.error} detail={admin ? x.stage : null} />;
  return <Ready x={x} data={x.data} canListen={canListen} canMap={canMap} canRerun={canRerun} audioOn={audioOn} />;
}

// ───────── while reading ─────────

const STEPS = ["Opening the PDF", "Reading the argument, the design, the results and the methods", "Appraising the quality and checking every quote"];

function Reading({ id, stage: first }: { id: string; stage: string | null }) {
  const router = useRouter();
  const [stage, setStage] = useState(first);
  const [error, setError] = useState<string | null>(null);
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const tick = setInterval(() => setSecs((s) => s + 1), 1000);
    const poll = setInterval(async () => {
      const s = await xrayStatusAction(id).catch(() => null);
      if (!s) return;
      if (s.status !== "reading") {
        clearInterval(poll);
        if (s.status === "failed") setError(s.error ?? "Something went wrong.");
        router.refresh();
      } else setStage(s.stage);
    }, 3000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [id, router]);
  const at = Math.max(0, STEPS.indexOf(stage ?? ""));
  return (
    <div className="card mx-auto max-w-xl p-6">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-green text-white"><Icon name="xray" size={20} /></span>
        <div>
          <h2 className="text-xl font-extrabold">X-raying the paper</h2>
          <p className="text-sm text-ink-muted">Usually about a minute. You can leave this page; it carries on.</p>
        </div>
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-green-tint">
        <div className="ts-indeterminate h-full w-1/3 rounded-full bg-green" />
      </div>
      <ol className="mt-5 flex flex-col gap-2.5">
        {STEPS.map((s, i) => (
          <li key={s} className={`flex items-center gap-2.5 text-[15px] ${i < at ? "text-green" : i === at ? "font-bold text-ink" : "text-ink-muted"}`}>
            {i < at ? <Icon name="check" size={16} /> : i === at ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-green/30 border-t-green" /> : <span className="h-4 w-4 rounded-full border-2 border-line" />}
            {s}
          </li>
        ))}
      </ol>
      <p className="mt-4 text-[13px] text-ink-muted">{secs}s</p>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}

function Failed({ id, error, detail }: { id: string; error: string | null; detail?: string | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="card mx-auto max-w-xl p-6">
      <h2 className="text-xl font-extrabold">This X-ray didn&apos;t finish</h2>
      <p className="mt-1 text-ink-muted">{error ?? "Something went wrong."}</p>
      {detail && <p className="mt-2 rounded-sm bg-parchment p-2 font-mono text-[12px] break-all text-ink-muted">Admin detail: {detail}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          className="btn-primary"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const r = await retryXrayAction(id);
              if (r?.error) setMsg(r.error);
              else router.refresh();
            })
          }
        >
          {busy ? "Starting…" : "Try again"}
        </button>
        <button className="btn-outline" disabled={busy} onClick={() => start(() => deleteXrayAction(id))}>Delete</button>
      </div>
      {msg && <p className="mt-2 text-sm text-red-700">{msg}</p>}
    </div>
  );
}

// ───────── the X-ray ─────────

function Ready({ x, data: base, canListen, canMap, canRerun, audioOn }: { x: Xray; data: XrayData; canListen: boolean; canMap: boolean; canRerun: boolean; audioOn: boolean }) {
  const [src, setSrc] = useState<Src | null>(null);
  // the reading level rewrites the overview and the argument's wording; quotes, numbers and pages stay
  const [level, setLevel] = useState<Level>("masters");
  const [lt, setLt] = useState<LevelText | null>(null);
  const data = useMemo<XrayData>(() => {
    if (!lt) return base;
    return {
      ...base,
      meta: { ...base.meta, oneLine: lt.oneLine },
      summary: base.summary.map((t, i) => ({ ...t, text: lt.summary[i] ?? t.text })),
      argument: { ...base.argument, claim: { ...base.argument.claim, text: lt.claim }, points: base.argument.points.map((p, i) => ({ ...p, text: lt.points[i] ?? p.text })) },
    };
  }, [base, lt]);
  const open: Open = (s) => setSrc(s);
  const [active, setActive] = useState<string>("overview");
  useEffect(() => {
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver((entries) => {
      const seen = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (seen[0]) setActive(seen[0].target.id);
    }, { rootMargin: "-120px 0px -60% 0px" });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
  const c = data.checks;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 100);
  return (
    <div className={src ? "lg:pr-[420px]" : ""}>
      {/* headline */}
      <div className="card p-5">
        <p className="text-[17px] leading-snug font-bold">{data.meta.oneLine}</p>
        <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
          {data.meta.design && <Badge tone="green" icon="flask">{data.meta.design}</Badge>}
          {data.meta.field && <Badge tone="plain">{data.meta.field}</Badge>}
          <Badge tone={data.appraisal.met / Math.max(1, data.appraisal.total) >= 0.7 ? "green" : data.appraisal.met / Math.max(1, data.appraisal.total) >= 0.45 ? "amber" : "red"} icon="shield">
            Quality {fmt(data.appraisal.met)} of {data.appraisal.total}
          </Badge>
          <Badge tone={pct(c.found, c.quotes) >= 90 ? "green" : "amber"} icon="quote" title="Quotes found word for word (or nearly) in the paper's text">
            {c.found} of {c.quotes} quotes found in the paper
          </Badge>
          {c.numbers > 0 && (
            <Badge tone={c.numbersFound === c.numbers ? "green" : "amber"} icon="table" title="Numbers in the redrawn charts found in the paper's text">
              {c.numbersFound} of {c.numbers} chart numbers checked
            </Badge>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <a href={`/api/xray/${x.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-green"><Icon name="book" size={15} /> Open the PDF</a>
          <a href={`/api/xray/${x.id}?what=md`} className="inline-flex items-center gap-1 font-bold text-green"><Icon name="download" size={15} /> Download the X-ray</a>
          {canListen && <ActionLink icon="headphones" label="Listen to it" run={() => xrayListenAction(x.id)} />}
          {canMap && <ActionLink icon="map" label="See it on a Research Map" run={() => xrayMapAction(x.id)} />}
          <a href={`/api/xray/${x.id}?what=highlighted`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-green"><Icon name="pen" size={15} /> Highlighted PDF</a>
          <ShareCard id={x.id} title={base.meta.title} oneLine={base.meta.oneLine} />
          <DeleteLink id={x.id} />
        </div>
      </div>

      <BriefingBar id={x.id} initial={x.extras.briefing} enabled={audioOn} />

      {/* section nav */}
      <nav className="no-scrollbar sticky top-0 z-20 -mx-4 mt-4 flex gap-1.5 overflow-x-auto bg-parchment/95 px-4 py-2 backdrop-blur sm:mx-0 sm:rounded-sm sm:px-2">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} className={`flex-none rounded-full px-3.5 py-1.5 text-sm font-bold no-underline ${active === s.id ? "bg-green text-white" : "text-ink-muted hover:bg-green-tint hover:text-green"}`}>
            {s.label}
          </a>
        ))}
      </nav>

      <div className="mt-4 flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <LevelSlider id={x.id} level={level} onChange={(l, t) => { setLevel(l); setLt(t); }} />
          <Overview data={data} open={open} />
        </div>
        <CiteSection id={x.id} initial={x.extras.cite} open={open} />
        <ArgumentMap data={data} open={open} />
        <Design data={data} open={open} />
        <MethodSection id={x.id} initial={x.extras.method} initialPlan={x.extras.replicate} canRerun={canRerun} open={open} />
        <Results data={data} id={x.id} />
        <Quality data={data} open={open} />
        <Words data={data} id={x.id} />
        <Quiz data={data} />
        <VivaSection id={x.id} initial={x.extras.viva} />
        <p className="text-center text-[13px] text-ink-muted">
          Drawn from the paper by AI and checked against its text. Click anything with a <Icon name="quote" size={12} className="inline" /> to see the paper&apos;s own words. Always read the paper before citing it.
        </p>
      </div>

      {src && <SourcePanel id={x.id} src={src} onClose={() => setSrc(null)} />}
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Badge({ tone, icon, title, children }: { tone: "green" | "amber" | "red" | "plain"; icon?: IconName; title?: string; children: React.ReactNode }) {
  const cls = { green: "bg-green-tint text-green", amber: "bg-amber-tint text-amber-deep", red: "bg-red-50 text-red-800", plain: "bg-parchment text-ink-muted" }[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-bold ${cls}`}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

function ActionLink({ icon, label, run }: { icon: IconName; label: string; run: () => Promise<{ error?: string } | undefined> }) {
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          start(async () => {
            const r = await run();
            if (r?.error) setMsg(r.error);
          })
        }
        className="inline-flex items-center gap-1 font-bold text-green"
      >
        <Icon name={icon} size={15} /> {busy ? "Opening…" : label}
      </button>
      {msg && <span className="text-[13px] text-red-700">{msg}</span>}
    </span>
  );
}

function DeleteLink({ id }: { id: string }) {
  const [ask, setAsk] = useState(false);
  const [busy, start] = useTransition();
  if (!ask) return <button type="button" onClick={() => setAsk(true)} className="font-bold text-ink-muted hover:text-ink">Delete</button>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="text-ink-muted">Delete this X-ray?</span>
      <button type="button" disabled={busy} onClick={() => start(() => deleteXrayAction(id))} className="font-bold text-red-700">{busy ? "Deleting…" : "Yes, delete"}</button>
      <button type="button" onClick={() => setAsk(false)} className="font-bold text-ink-muted">Cancel</button>
    </span>
  );
}

/** The little quote mark that opens the paper's own words. */
function Cite({ label, quote, open, light }: { label: string; quote?: Quote; open: Open; light?: boolean }) {
  if (!quote) return null;
  const miss = quote.check === "missing";
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        open({ label, quote });
      }}
      title={miss ? "This wording wasn't found in the paper: check it" : `See the paper's words${quote.page ? ` (p. ${quote.page})` : ""}`}
      className={`ml-1 inline-flex items-center gap-0.5 rounded px-1 align-middle text-[11.5px] font-bold ${light ? "text-amber hover:bg-white/10" : miss ? "text-amber-deep hover:bg-amber-tint" : "text-green hover:bg-green-tint"}`}
    >
      <Icon name="quote" size={11} />
      {quote.page ? `p. ${quote.page}` : ""}
      {miss && " ?"}
    </button>
  );
}

function Section({ id, icon, title, sub, children }: { id: string; icon: IconName; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16">
      <div className="mb-3 flex items-end gap-2.5">
        <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-green text-white"><Icon name={icon} size={17} /></span>
        <div>
          <h2 className="text-[22px] leading-tight font-extrabold">{title}</h2>
          {sub && <p className="text-[13.5px] text-ink-muted">{sub}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

// ───────── overview ─────────

function Overview({ data, open }: { data: XrayData; open: Open }) {
  const m = data.meta;
  return (
    <Section id="overview" icon="book" title="Overview" sub="The paper in brief">
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="card p-5">
          {data.question && (
            <div className="mb-4 rounded-sm border-l-4 border-amber bg-parchment px-4 py-3">
              <div className="text-[12px] font-bold tracking-wide text-amber-deep uppercase">The question</div>
              <p className="mt-0.5 font-bold">{data.question.text}<Cite label="The question" quote={data.question.quote} open={open} /></p>
            </div>
          )}
          <p className="leading-relaxed">
            {data.summary.map((s, i) => (
              <span key={i}>
                {s.text}
                <Cite label="Summary" quote={s.quote} open={open} />{" "}
              </span>
            ))}
          </p>
          {data.results.findings.length > 0 && (
            <>
              <h3 className="mt-5 text-[12px] font-bold tracking-wide text-green uppercase">Key findings</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {data.results.findings.map((f, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-0.5 grid h-5 w-5 flex-none place-items-center rounded-full bg-green-tint text-[11px] font-extrabold text-green">{i + 1}</span>
                    <span>{f.text}<Cite label="Finding" quote={f.quote} open={open} /></span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="flex flex-col gap-4">
          <div className="card p-5 text-[14.5px]">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              {m.authors && <><dt className="text-ink-muted">Authors</dt><dd>{m.authors}</dd></>}
              {m.year && <><dt className="text-ink-muted">Year</dt><dd>{m.year}</dd></>}
              {m.journal && <><dt className="text-ink-muted">Published in</dt><dd>{m.journal}</dd></>}
              <dt className="text-ink-muted">Data from</dt>
              <dd>{data.design.places.length ? data.design.places.join(", ") : "not reported"}</dd>
              <dt className="text-ink-muted">Collected</dt>
              <dd>{data.design.period}</dd>
              {m.doi && <><dt className="text-ink-muted">DOI</dt><dd className="break-all"><a href={`https://doi.org/${m.doi}`} target="_blank" rel="noreferrer" className="text-green underline">{m.doi}</a></dd></>}
            </dl>
            {m.keywords.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {m.keywords.map((k) => <span key={k} className="rounded-full bg-parchment px-2.5 py-0.5 text-[12.5px] text-ink-muted">{k}</span>)}
              </div>
            )}
          </div>
          {data.limitations.length > 0 && (
            <div className="card p-5">
              <h3 className="text-[12px] font-bold tracking-wide text-amber-deep uppercase">Limitations the authors state</h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px]">
                {data.limitations.map((l, i) => <li key={i}>{l.text}<Cite label="Limitation" quote={l.quote} open={open} /></li>)}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

// ───────── argument map ─────────

const STRENGTH = {
  strong: { label: "Strong support", cls: "border-green bg-white", chip: "bg-green-tint text-green" },
  moderate: { label: "Some support", cls: "border-amber bg-white", chip: "bg-amber-tint text-amber-deep" },
  weak: { label: "Weak support", cls: "border-red-400 bg-white", chip: "bg-red-50 text-red-800" },
} as const;
const EVIDENCE_ICON: Record<Evidence["kind"], IconName> = { data: "chart", citation: "book", quote: "message", reasoning: "pen" };
const EVIDENCE_LABEL: Record<Evidence["kind"], string> = { data: "Data", citation: "Cited study", quote: "Participant", reasoning: "Reasoning only" };

function ArgumentMap({ data, open }: { data: XrayData; open: Open }) {
  const a = data.argument;
  const [focus, setFocus] = useState<number | null>(null);
  return (
    <Section id="argument" icon="layers" title="Argument map" sub="What the paper claims, what holds it up, and how firmly">
      <div className="card overflow-hidden p-4 sm:p-6">
        <div className="mx-auto max-w-xl rounded-md bg-green-deep px-5 py-4 text-center text-white">
          <div className="text-[11.5px] font-bold tracking-wide text-amber uppercase">Main claim</div>
          <p className="mt-1 text-[17px] leading-snug font-bold">
            {a.claim.text}
            <Cite label="Main claim" quote={a.claim.quote} open={open} light />
          </p>
        </div>
        {a.points.length > 0 && (
          <ul className="xbranches">
            {a.points.map((p, i) => (
              <li key={i}>
                <PointCard p={p} n={i + 1} open={open} focused={focus === i} dim={focus !== null && focus !== i} onFocus={() => setFocus(focus === i ? null : i)} />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[12.5px] text-ink-muted">
          {(["strong", "moderate", "weak"] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded-sm border-2 ${STRENGTH[k].cls}`} />{STRENGTH[k].label}</span>
          ))}
          {(Object.keys(EVIDENCE_ICON) as Evidence["kind"][]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1"><Icon name={EVIDENCE_ICON[k]} size={12} />{EVIDENCE_LABEL[k]}</span>
          ))}
        </div>
      </div>
      {(a.pushback.length > 0 || a.assumptions.length > 0) && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {a.pushback.length > 0 && (
            <div className="card border-dashed p-5">
              <h3 className="flex items-center gap-2 text-[12px] font-bold tracking-wide text-amber-deep uppercase"><Icon name="undo" size={14} /> Push-back the paper raises</h3>
              <ul className="mt-2 flex flex-col gap-2.5 text-[14.5px]">
                {a.pushback.map((p, i) => (
                  <li key={i}>
                    {p.text}
                    <Cite label="Push-back" quote={p.quote} open={open} />
                    {p.why && <div className="text-[13px] text-ink-muted">{p.why}</div>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {a.assumptions.length > 0 && (
            <div className="card p-5">
              <h3 className="flex items-center gap-2 text-[12px] font-bold tracking-wide text-red-800 uppercase"><Icon name="search" size={14} /> Taken for granted</h3>
              <p className="mt-1 text-[12.5px] text-ink-muted">Our reading: things the argument assumes without evidence. Worth questioning.</p>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[14.5px]">
                {a.assumptions.map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function PointCard({ p, n, open, focused, dim, onFocus }: { p: Point; n: number; open: Open; focused: boolean; dim: boolean; onFocus: () => void }) {
  const st = STRENGTH[p.strength];
  return (
    <div className={`transition-opacity ${dim ? "opacity-40" : ""}`}>
      <button type="button" onClick={onFocus} className={`block w-full rounded-md border-2 p-3 text-left ${st.cls} ${focused ? "shadow-md" : ""}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-extrabold text-ink-muted">POINT {n}</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${st.chip}`}>{st.label}</span>
        </div>
        <p className="mt-1 text-[14.5px] leading-snug font-bold">
          {p.text}
          <Cite label={`Point ${n}`} quote={p.quote} open={open} />
        </p>
        {(focused || p.strength === "weak") && p.why && <p className="mt-1.5 text-[12.5px] text-ink-muted">{p.why}</p>}
      </button>
      <div className="mt-2 flex flex-col gap-1.5 pl-3">
        {p.evidence.map((e, i) => (
          <button
            key={i}
            type="button"
            onClick={() => e.quote && open({ label: `Evidence for point ${n}`, quote: e.quote })}
            className={`flex items-start gap-1.5 rounded-sm border border-line bg-parchment px-2 py-1.5 text-left text-[12.5px] leading-snug ${e.quote ? "hover:border-green" : "cursor-default"}`}
          >
            <Icon name={EVIDENCE_ICON[e.kind]} size={13} className={`mt-0.5 flex-none ${e.kind === "reasoning" ? "text-amber-deep" : "text-green"}`} />
            <span className="min-w-0 flex-1">{e.text}</span>
            {e.quote && <CheckDot q={e.quote} />}
          </button>
        ))}
        {!p.evidence.length && <p className="text-[12.5px] text-red-800">No evidence given for this point.</p>}
      </div>
    </div>
  );
}

function CheckDot({ q }: { q: Quote }) {
  const t = q.check === "exact" ? ["bg-green", "Found word for word in the paper"] : q.check === "close" ? ["bg-amber", "Found nearly word for word"] : ["bg-red-500", "Not found in the paper's text"];
  return <span title={t[1]} className={`mt-1 h-2 w-2 flex-none rounded-full ${t[0]}`} />;
}

// ───────── study design ─────────

const STAGE_ICON: Record<Stage["stage"], IconName> = { setting: "globe", participants: "cap", sampling: "filter", data: "clipboard", analysis: "chart", output: "check" };
const STAGE_LABEL: Record<Stage["stage"], string> = { setting: "Setting", participants: "Participants", sampling: "Sampling", data: "Data", analysis: "Analysis", output: "Output" };

function Design({ data, open }: { data: XrayData; open: Open }) {
  const d = data.design;
  const max = Math.max(1, ...d.flow.map((f) => f.n));
  return (
    <Section id="design" icon="flask" title="Study design" sub="How the study was done, step by step">
      <div className="card p-4 sm:p-6">
        {d.stages.length ? (
          <ol className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-stretch">
            {d.stages.map((s, i) => (
              <li key={i} className="flex flex-col md:flex-1 md:flex-row md:items-center">
                <div className="flex-1 rounded-md border border-line bg-white p-3 md:min-w-[150px]">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-bold tracking-wide text-green uppercase"><Icon name={STAGE_ICON[s.stage]} size={13} />{STAGE_LABEL[s.stage]}</div>
                  <div className="mt-1 leading-snug font-bold">{s.label}<Cite label={STAGE_LABEL[s.stage]} quote={s.quote} open={open} /></div>
                  {s.detail && <div className="mt-0.5 text-[13px] leading-snug text-ink-muted">{s.detail}</div>}
                </div>
                {i < d.stages.length - 1 && <span className="self-center py-0.5 text-green md:px-1 md:py-0"><span className="hidden md:inline">→</span><span className="md:hidden">↓</span></span>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-ink-muted">This paper doesn&apos;t report an empirical study (for example, a theoretical or review paper without a method section).</p>
        )}
        {d.flow.length >= 2 && (
          <div className="mt-6">
            <h3 className="text-[12px] font-bold tracking-wide text-green uppercase">Who took part, at each step</h3>
            <div className="mt-2 flex flex-col gap-1.5">
              {d.flow.map((f, i) => {
                const prev = i > 0 ? d.flow[i - 1].n : null;
                const lost = prev !== null && prev > f.n ? prev - f.n : 0;
                return (
                  <div key={i} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3 sm:grid-cols-[minmax(0,13rem)_1fr]">
                    <span className="truncate text-[13.5px]" title={f.label}>{f.label}</span>
                    <div className="flex items-center gap-2">
                      <div className="h-6 rounded-sm bg-green" style={{ width: `${Math.max(3, (f.n / max) * 100)}%` }} />
                      <span className="text-[13.5px] font-bold whitespace-nowrap">{f.n.toLocaleString()}</span>
                      {lost > 0 && <span className="text-[12px] whitespace-nowrap text-ink-muted">−{lost.toLocaleString()}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <div className="mt-5 flex flex-wrap gap-2 text-[13px]">
          <Badge tone="plain" icon="globe">{d.places.length ? d.places.join(", ") : "Place not reported"}</Badge>
          <Badge tone="plain" icon="clock">{d.period}</Badge>
          <Badge tone={/not reported/i.test(d.ethics) ? "amber" : "plain"} icon="shield">Ethics: {d.ethics}</Badge>
        </div>
      </div>
    </Section>
  );
}

// ───────── results ─────────

function Results({ data, id }: { data: XrayData; id: string }) {
  const charts = data.results.charts;
  return (
    <Section id="results" icon="chart" title="Results, redrawn" sub="The key numbers from the paper's tables, as charts">
      {charts.length ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {charts.map((c, i) => <ChartCard key={i} c={c} id={id} />)}
        </div>
      ) : (
        <div className="card p-5 text-ink-muted">This paper has no numeric results to chart. Its findings are in the overview.</div>
      )}
      {charts.length > 0 && data.results.findings.length > 0 && (
        <p className="mt-2 text-[13px] text-ink-muted">What the numbers mean in words is under <a href="#overview" className="text-green underline">Key findings</a>.</p>
      )}
    </Section>
  );
}

function ChartCard({ c, id }: { c: Chart; id: string }) {
  const missing = c.rows.filter((r) => !r.found).length;
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="leading-snug font-extrabold">{c.title}</h3>
          <p className="text-[13px] text-ink-muted">
            {c.measure}
            {c.source && " · "}
            {c.source && (c.page ? <a href={`/api/xray/${id}#page=${c.page}`} target="_blank" rel="noreferrer" className="text-green underline">{c.source}, p. {c.page}</a> : c.source)}
          </p>
        </div>
        {missing === 0 ? <Badge tone="green" icon="check">Numbers checked</Badge> : <Badge tone="amber" icon="search">{missing} to check</Badge>}
      </div>
      <div className="mt-3">{c.kind === "estimate" ? <Forest c={c} /> : <Bars c={c} />}</div>
      {c.note && <p className="mt-2 text-[13px] text-ink-muted">{c.note}</p>}
      {missing > 0 && <p className="mt-1 text-[12.5px] text-amber-deep">Rows marked ? have a number we couldn&apos;t find in the paper&apos;s text. Check them against {c.source || "the table"} before using them.</p>}
    </div>
  );
}

const W = 640;
const LABEL_W = 190;
const VALUE_W = 110;

function Forest({ c }: { c: Chart }) {
  const rowH = 28;
  const top = 10;
  const H = top + c.rows.length * rowH + 34;
  const x0 = LABEL_W + 8;
  const x1 = W - VALUE_W - 8;
  const vals = c.rows.flatMap((r) => [r.value, r.low ?? r.value, r.high ?? r.value]).concat(c.nullValue ?? []);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const t = (v: number) => (c.log ? Math.log(v) : v);
  if (c.log) {
    lo = Math.min(lo, 1 / 1.25);
    hi = Math.max(hi, 1.25);
  }
  const pad = (t(hi) - t(lo)) * 0.08 || 1;
  const a = t(lo) - pad;
  const b = t(hi) + pad;
  const X = (v: number) => x0 + ((t(v) - a) / (b - a)) * (x1 - x0);
  const ticks = c.log ? niceLogTicks(lo, hi) : niceTicks(a, b);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={c.title}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={X(v)} x2={X(v)} y1={top} y2={H - 26} stroke="#ece3d3" />
          <text x={X(v)} y={H - 10} textAnchor="middle" fontSize="11" fill="#4b5c51">{short(v)}</text>
        </g>
      ))}
      {c.nullValue !== null && <line x1={X(c.nullValue)} x2={X(c.nullValue)} y1={top - 4} y2={H - 26} stroke="#13261c" strokeDasharray="4 3" />}
      {c.rows.map((r, i) => {
        const y = top + i * rowH + rowH / 2;
        const col = r.sig === false ? "#9aa59e" : "#0f3d2a";
        return (
          <g key={i}>
            {i % 2 === 0 && <rect x={0} y={y - rowH / 2} width={W} height={rowH} fill="#fbf4e8" opacity={0.6} />}
            <text x={LABEL_W} y={y + 4} textAnchor="end" fontSize="12.5" fill="#13261c">{clip(r.label, 28)}{r.found ? "" : " ?"}</text>
            {r.low !== undefined && r.high !== undefined && <line x1={X(r.low)} x2={X(r.high)} y1={y} y2={y} stroke={col} strokeWidth="2" />}
            <rect x={X(r.value) - 5} y={y - 5} width={10} height={10} fill={col} rx="1.5" />
            <text x={W - VALUE_W + 4} y={y + 4} fontSize="11.5" fill={r.found ? "#13261c" : "#8a4b16"} fontWeight={r.sig ? 700 : 400}>{r.shown}{r.sig ? "*" : ""}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Bars({ c }: { c: Chart }) {
  const groups = [...new Set(c.rows.map((r) => r.group ?? ""))];
  const labels = [...new Set(c.rows.map((r) => r.label))];
  // side-by-side bars only when a label really has several series; otherwise one bar per row, coloured by series
  const multi = groups.length > 1 && labels.some((l) => c.rows.filter((r) => r.label === l).length > 1);
  const legend = groups.length > 1;
  const COLORS = ["#0f3d2a", "#f4a261", "#6b8f7b", "#8a4b16"];
  const barH = multi ? 12 : 18;
  const rowH = multi ? groups.length * (barH + 3) + 10 : 28;
  const top = legend ? 26 : 6;
  const H = top + labels.length * rowH + 8;
  const max = Math.max(...c.rows.map((r) => Math.abs(r.value)), c.kind === "share" && c.rows.every((r) => r.value <= 100) ? 100 : 0) || 1;
  const x0 = LABEL_W + 8;
  const x1 = W - VALUE_W + 20;
  const X = (v: number) => x0 + (Math.abs(v) / max) * (x1 - x0);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={c.title}>
      {legend && groups.map((g, i) => (
        <g key={g}>
          <rect x={x0 + i * 120} y={4} width={10} height={10} fill={COLORS[i % 4]} rx="2" />
          <text x={x0 + i * 120 + 14} y={13} fontSize="11.5" fill="#13261c">{clip(g, 16)}</text>
        </g>
      ))}
      {labels.map((l, i) => {
        const y = top + i * rowH;
        return (
          <g key={l}>
            <text x={LABEL_W} y={y + rowH / 2 + 2} textAnchor="end" fontSize="12.5" fill="#13261c">{clip(l, 28)}</text>
            {groups.map((g, gi) => {
              const r = c.rows.find((x) => x.label === l && (x.group ?? "") === g);
              if (!r) return null;
              const by = multi ? y + 4 + gi * (barH + 3) : y + (rowH - barH) / 2;
              return (
                <g key={g}>
                  <rect x={x0} y={by} width={Math.max(2, X(r.value) - x0)} height={barH} fill={COLORS[gi % 4]} rx="2" />
                  <text x={X(r.value) + 5} y={by + barH / 2 + 4} fontSize="11.5" fill={r.found ? "#13261c" : "#8a4b16"} fontWeight={r.sig ? 700 : 400}>
                    {r.shown}{c.kind === "share" && !/%/.test(r.shown) ? "%" : ""}{r.sig ? "*" : ""}{r.found ? "" : " ?"}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const short = (v: number) => (Math.abs(v) >= 100 ? String(Math.round(v)) : String(Number(v.toPrecision(2))));
function niceTicks(a: number, b: number) {
  const span = b - a;
  const step = Math.pow(10, Math.floor(Math.log10(span / 4)));
  const m = span / step > 20 ? 5 : span / step > 8 ? 2 : 1;
  const st = step * m;
  const out: number[] = [];
  for (let v = Math.ceil(a / st) * st; v <= b + 1e-9; v += st) out.push(Number(v.toFixed(6)));
  return out;
}
function niceLogTicks(lo: number, hi: number) {
  const all = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 10, 20, 50, 100];
  const inside = all.filter((v) => v >= lo * 0.9 && v <= hi * 1.1);
  return inside.length > 7 ? inside.filter((_, i) => i % 2 === 0 || inside[i] === 1) : inside;
}

// ───────── quality ─────────

const ANSWER: Record<string, { icon: IconName; cls: string; label: string }> = {
  yes: { icon: "check", cls: "bg-green-tint text-green", label: "Yes" },
  partly: { icon: "filter", cls: "bg-amber-tint text-amber-deep", label: "Partly" },
  no: { icon: "x", cls: "bg-red-50 text-red-800", label: "No" },
  unclear: { icon: "search", cls: "bg-parchment text-ink-muted", label: "Can't tell" },
};

function Quality({ data, open }: { data: XrayData; open: Open }) {
  const q = data.appraisal;
  const share = q.total ? q.met / q.total : 0;
  const R = 34;
  const C = 2 * Math.PI * R;
  return (
    <Section id="quality" icon="shield" title="Quality check" sub={q.toolName}>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <div className="card flex flex-col gap-4 p-5">
          <div className="flex items-center gap-4">
            <svg viewBox="0 0 84 84" className="h-24 w-24 flex-none" role="img" aria-label={`${fmt(q.met)} of ${q.total} criteria met`}>
              <circle cx="42" cy="42" r={R} fill="none" stroke="#ece3d3" strokeWidth="9" />
              <circle cx="42" cy="42" r={R} fill="none" stroke={share >= 0.7 ? "#0f3d2a" : share >= 0.45 ? "#f4a261" : "#b91c1c"} strokeWidth="9" strokeDasharray={`${share * C} ${C}`} strokeLinecap="round" transform="rotate(-90 42 42)" />
              <text x="42" y="40" textAnchor="middle" fontSize="18" fontWeight="800" fill="#13261c">{fmt(q.met)}</text>
              <text x="42" y="55" textAnchor="middle" fontSize="10" fill="#4b5c51">of {q.total}</text>
            </svg>
            <p className="text-[14.5px] leading-snug">{q.verdict}</p>
          </div>
          {q.strengths.length > 0 && (
            <div>
              <h3 className="text-[12px] font-bold tracking-wide text-green uppercase">Strengths</h3>
              <ul className="mt-1.5 flex flex-col gap-1.5 text-[14px]">{q.strengths.map((s, i) => <li key={i} className="flex gap-2"><Icon name="check" size={14} className="mt-1 flex-none text-green" />{s}</li>)}</ul>
            </div>
          )}
          {q.weaknesses.length > 0 && (
            <div>
              <h3 className="text-[12px] font-bold tracking-wide text-red-800 uppercase">Weaknesses</h3>
              <ul className="mt-1.5 flex flex-col gap-1.5 text-[14px]">{q.weaknesses.map((s, i) => <li key={i} className="flex gap-2"><Icon name="x" size={14} className="mt-1 flex-none text-red-700" />{s}</li>)}</ul>
            </div>
          )}
        </div>
        <ol className="card divide-y divide-line p-0">
          {q.items.map((it, i) => {
            const a = ANSWER[it.answer];
            return (
              <li key={i} className="flex gap-3 p-3.5">
                <span className={`inline-flex h-7 flex-none items-center gap-1 self-start rounded-full px-2.5 text-[12px] font-bold ${a.cls}`}><Icon name={a.icon} size={12} />{a.label}</span>
                <div className="min-w-0">
                  <div className="text-[14.5px] leading-snug font-bold">{it.q}</div>
                  {it.note && <div className="mt-0.5 text-[13.5px] text-ink-muted">{it.note}<Cite label={it.q} quote={it.quote} open={open} /></div>}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </Section>
  );
}

// ───────── words ─────────

const KIND_LABEL = { method: "Method", concept: "Concept", statistic: "Statistic", acronym: "Acronym", theory: "Theory" } as const;

function Words({ data, id }: { data: XrayData; id: string }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const kinds = [...new Set(data.glossary.map((g) => g.kind))];
  const shown = useMemo(() => data.glossary.filter((g) => (!kind || g.kind === kind) && (!q || `${g.term} ${g.plain}`.toLowerCase().includes(q.toLowerCase()))), [data.glossary, q, kind]);
  if (!data.glossary.length) return null;
  return (
    <Section id="words" icon="pen" title="Jargon decoder" sub="The paper's terms, in plain words">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search terms" className="field max-w-xs" />
        <button type="button" onClick={() => setKind(null)} className={`rounded-full px-3 py-1 text-[13px] font-bold ${!kind ? "bg-green text-white" : "bg-white text-ink-muted"}`}>All</button>
        {kinds.map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-full px-3 py-1 text-[13px] font-bold ${kind === k ? "bg-green text-white" : "bg-white text-ink-muted"}`}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((g) => (
          <div key={g.term} className="card p-4">
            <div className="flex items-start justify-between gap-2">
              <span className="font-extrabold">{g.term}</span>
              <span className="rounded-full bg-parchment px-2 py-0.5 text-[11px] font-bold text-ink-muted">{KIND_LABEL[g.kind]}</span>
            </div>
            <p className="mt-1 text-[14px] leading-snug">{g.plain}</p>
            {g.page && <a href={`/api/xray/${id}#page=${g.page}`} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[12.5px] text-green underline">Used on p. {g.page}</a>}
          </div>
        ))}
      </div>
    </Section>
  );
}

// ───────── quiz ─────────

function Quiz({ data }: { data: XrayData }) {
  const [picked, setPicked] = useState<Record<number, number>>({});
  if (!data.quiz.length) return null;
  const done = Object.keys(picked).length;
  const right = data.quiz.filter((q, i) => picked[i] === q.answer).length;
  return (
    <Section id="quiz" icon="cap" title="Check your understanding" sub={`${data.quiz.length} questions on this paper`}>
      <div className="grid gap-3 md:grid-cols-2">
        {data.quiz.map((q, i) => {
          const p = picked[i];
          return (
            <div key={i} className="card p-4">
              <p className="font-bold">{i + 1}. {q.q}</p>
              <div className="mt-2 flex flex-col gap-1.5">
                {q.options.map((o, j) => {
                  const state = p === undefined ? "" : j === q.answer ? "border-green bg-green-tint" : j === p ? "border-red-400 bg-red-50" : "opacity-60";
                  return (
                    <button key={j} type="button" disabled={p !== undefined} onClick={() => setPicked({ ...picked, [i]: j })} className={`rounded-sm border border-line bg-white px-3 py-2 text-left text-[14px] ${state} ${p === undefined ? "hover:border-green" : ""}`}>
                      {o}
                    </button>
                  );
                })}
              </div>
              {p !== undefined && <p className={`mt-2 text-[13.5px] ${p === q.answer ? "text-green" : "text-red-800"}`}><b>{p === q.answer ? "Right." : "Not quite."}</b> {q.why}</p>}
            </div>
          );
        })}
      </div>
      {done > 0 && (
        <div className="mt-3 flex items-center gap-3 text-[14.5px]">
          <b>{right} of {done} right</b>
          <button type="button" onClick={() => setPicked({})} className="font-bold text-green">Start again</button>
        </div>
      )}
    </Section>
  );
}

// ───────── the paper's own words ─────────

function SourcePanel({ id, src, onClose }: { id: string; src: Src; onClose: () => void }) {
  const q = src.quote;
  const status =
    q.check === "exact"
      ? { cls: "bg-green-tint text-green", text: "Found word for word in the paper" }
      : q.check === "close"
        ? { cls: "bg-amber-tint text-amber-deep", text: "Found nearly word for word (the PDF's text differs slightly)" }
        : { cls: "bg-red-50 text-red-800", text: "We couldn't find this wording in the paper's text. Check it in the PDF before relying on it." };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <aside className="fixed inset-x-0 bottom-0 z-40 max-h-[75vh] overflow-y-auto rounded-t-lg border-t border-line bg-white p-5 shadow-2xl lg:inset-y-0 lg:right-0 lg:left-auto lg:max-h-none lg:w-[410px] lg:rounded-none lg:border-t-0 lg:border-l">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[12px] font-bold tracking-wide text-green uppercase">The paper&apos;s words</div>
          <div className="mt-0.5 text-[14px] font-bold">{src.label}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full hover:bg-parchment"><Icon name="x" size={16} /></button>
      </div>
      <blockquote className="mt-3 border-l-4 border-amber bg-parchment px-4 py-3 text-[15px] leading-relaxed italic">&ldquo;{q.text}&rdquo;</blockquote>
      <p className={`mt-3 rounded-sm px-3 py-2 text-[13px] font-bold ${status.cls}`}>{status.text}</p>
      {q.page && (
        <>
          <a href={`/api/xray/${id}#page=${q.page}`} target="_blank" rel="noreferrer" className="btn-primary mt-4 inline-flex min-h-10 px-4 text-sm">Open page {q.page} of the PDF ↗</a>
          <iframe key={`${q.page}`} src={`/api/xray/${id}#page=${q.page}&view=FitH`} title={`Page ${q.page}`} className="mt-4 hidden h-[62vh] w-full rounded-sm border border-line lg:block" />
        </>
      )}
    </aside>
  );
}
