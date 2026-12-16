"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { Quote } from "@/server/xray";
import type { Briefing, Cite, CiteLine, Level, LevelText, Method, Replicate, Style, VivaMark, VivaQ } from "@/server/xrayExtras";
import { xrayBriefingAction, xrayBriefingStatusAction, xrayCiteAction, xrayLevelAction, xrayMarkAction, xrayMethodAction, xrayReplicateAction, xrayRerunAction, xrayVivaAction } from "@/app/actions/xray";
import { Icon, type IconName } from "../Icons";

type Open = (s: { label: string; quote: Quote }) => void;

// ───────── shared bits ─────────

function useAi<T>(initial: T | undefined, run: () => Promise<{ ok: T } | { error: string }>) {
  const [data, setData] = useState<T | undefined>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const go = () =>
    start(async () => {
      setError(null);
      const r = await run();
      if ("ok" in r) setData(r.ok);
      else setError(r.error);
    });
  return { data, setData, error, busy, go };
}

function Make({ icon, title, text, cta, busy, error, onClick, wait }: { icon: IconName; title: string; text: string; cta: string; busy: boolean; error: string | null; onClick: () => void; wait: string }) {
  return (
    <div className="card flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center">
      <span className="grid h-11 w-11 flex-none place-items-center rounded-full bg-green-tint text-green"><Icon name={icon} size={20} /></span>
      <div className="min-w-0 flex-1">
        <div className="font-extrabold">{title}</div>
        <p className="text-[14px] text-ink-muted">{text}</p>
        {error && <p className="mt-1 text-[13.5px] text-red-700">{error}</p>}
      </div>
      <button type="button" className="btn-primary min-h-10 flex-none px-4 text-sm" disabled={busy} onClick={onClick}>
        {busy ? wait : cta}
      </button>
    </div>
  );
}

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text).catch(() => undefined);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="inline-flex flex-none items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[12px] font-bold text-green hover:border-green"
    >
      <Icon name={done ? "check" : "copy"} size={12} /> {done ? "Copied" : label}
    </button>
  );
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-full px-3 py-1 text-[13px] font-bold ${on ? "bg-green text-white" : "bg-white text-ink-muted hover:text-green"}`}>
      {children}
    </button>
  );
}

function Head({ id, icon, title, sub }: { id: string; icon: IconName; title: string; sub: string }) {
  return (
    <div id={id} className="mb-3 flex scroll-mt-16 items-end gap-2.5">
      <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-green text-white"><Icon name={icon} size={17} /></span>
      <div>
        <h2 className="text-[22px] leading-tight font-extrabold">{title}</h2>
        <p className="text-[13.5px] text-ink-muted">{sub}</p>
      </div>
    </div>
  );
}

// ───────── reading level ─────────

export const LEVEL_OPTIONS: { id: Level; label: string }[] = [
  { id: "school", label: "New to the topic" },
  { id: "undergrad", label: "Undergraduate" },
  { id: "masters", label: "Master's" },
  { id: "expert", label: "Expert" },
];

/** A slider from "new to the topic" to "expert": the overview and the argument rewrite themselves. */
export function LevelSlider({ id, level, onChange }: { id: string; level: Level; onChange: (l: Level, t: LevelText | null) => void }) {
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const i = LEVEL_OPTIONS.findIndex((l) => l.id === level);
  const pick = (n: number) => {
    const l = LEVEL_OPTIONS[n].id;
    if (l === level) return;
    if (l === "masters") return onChange(l, null);
    start(async () => {
      setError(null);
      const r = await xrayLevelAction(id, l);
      if ("ok" in r) onChange(l, r.ok);
      else setError(r.error);
    });
  };
  return (
    <div className="card flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-5">
      <div className="flex-none text-[13px] font-bold text-ink-muted">
        <Icon name="cap" size={14} className="mr-1 inline" />
        Reading level
      </div>
      <div className="min-w-0 flex-1">
        <input type="range" min={0} max={3} step={1} value={i} onChange={(e) => pick(Number(e.target.value))} disabled={busy} className="w-full accent-[#0f3d2a]" aria-label="Reading level" />
        <div className="mt-0.5 flex justify-between text-[12px] text-ink-muted">
          {LEVEL_OPTIONS.map((l, n) => (
            <button key={l.id} type="button" onClick={() => pick(n)} className={n === i ? "font-bold text-green" : ""}>{l.label}</button>
          ))}
        </div>
      </div>
      <div className="w-32 flex-none text-[12.5px] text-ink-muted">{busy ? "Rewriting…" : error ? <span className="text-red-700">{error}</span> : "Overview and argument follow this"}</div>
    </div>
  );
}

// ───────── audio briefing ─────────

export function BriefingBar({ id, initial, enabled }: { id: string; initial?: Briefing; enabled: boolean }) {
  const [b, setB] = useState<Briefing | undefined>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [script, setScript] = useState(false);
  useEffect(() => {
    if (b?.status !== "making") return;
    const t = setInterval(async () => {
      const s = await xrayBriefingStatusAction(id).catch(() => null);
      if (s && s.status !== "making") setB(s);
    }, 4000);
    return () => clearInterval(t);
  }, [b?.status, id]);
  if (!enabled && !b) return null;
  return (
    <div className="card mt-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-amber-tint text-amber-deep"><Icon name="headphones" size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="font-extrabold">Audio briefing</div>
          <div className="text-[13.5px] text-ink-muted">
            {b?.status === "ready"
              ? `${b.voices?.join(" and ") ?? "Two hosts"} talk through the paper · ${Math.max(1, Math.round((b.ms ?? 0) / 60000))} min`
              : b?.status === "making"
                ? "Writing and recording it: about two minutes. You can keep reading."
                : "Two hosts talk through the paper in about four minutes: the question, what was done, what was found, how far to trust it."}
          </div>
          {(error || b?.status === "failed") && <p className="mt-1 text-[13px] text-red-700">{error ?? b?.error}</p>}
        </div>
        {b?.status !== "ready" && (
          <button
            type="button"
            className="btn-amber min-h-10 px-4 text-sm"
            disabled={busy || b?.status === "making"}
            onClick={() =>
              start(async () => {
                setError(null);
                const r = await xrayBriefingAction(id);
                if ("error" in r) setError(r.error);
                else setB({ status: "making", startedAt: new Date().toISOString() });
              })
            }
          >
            {b?.status === "making" ? "Recording…" : busy ? "Starting…" : b?.status === "failed" ? "Try again" : "Make the briefing"}
          </button>
        )}
      </div>
      {b?.status === "ready" && (
        <div className="mt-3">
          <audio controls preload="none" src={`/api/xray/${id}?what=briefing`} className="w-full" />
          <div className="mt-2 flex flex-wrap gap-4 text-[13px]">
            <a href={`/api/xray/${id}?what=briefing&download=1`} className="inline-flex items-center gap-1 font-bold text-green"><Icon name="download" size={14} /> Download MP3</a>
            <button type="button" onClick={() => setScript(!script)} className="font-bold text-green">{script ? "Hide the script" : "Read the script"}</button>
          </div>
          {script && b.script && (
            <div className="mt-3 flex max-h-80 flex-col gap-2 overflow-y-auto rounded-sm bg-parchment p-3 text-[14px]">
              {b.script.map((t, i) => (
                <p key={i}><b className={t.who ? "text-amber-deep" : "text-green"}>{b.voices?.[t.who] ?? (t.who ? "B" : "A")}:</b> {t.text}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ───────── share card ─────────

export function ShareCard({ id, title, oneLine }: { id: string; title: string; oneLine: string }) {
  const [open, setOpen] = useState(false);
  const post = `I just X-rayed "${title}": ${oneLine}\n\nArgument, design, results and quality, each checked against the paper, with The True Scholars' Paper X-ray. #research #phd #academictwitter`;
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 font-bold text-green"><Icon name="share" size={15} /> Share card</button>
      {open && (
        <div className="basis-full rounded-sm border border-line bg-parchment p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/xray/${id}?what=card`} alt="Share card for this paper" className="w-full max-w-xl rounded-sm border border-line" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <a href={`/api/xray/${id}?what=card&download=1`} className="btn-primary inline-flex min-h-9 px-3 text-[13px]">Download image</a>
            <Copy text={post} label="Copy post text" />
            <span className="text-[12.5px] text-ink-muted">Attach the image to a LinkedIn or X post.</span>
          </div>
        </div>
      )}
    </>
  );
}

// ───────── cite it ─────────

const KIND_LABEL: Record<CiteLine["kind"], string> = { claim: "Main claim", finding: "Finding", number: "Key number", method: "Method", context: "Context", limitation: "Limitation" };

function surnameText(c: Cite, style: Style, paren: boolean) {
  const n = c.ref.surnames;
  if (!n.length) return "Anonymous";
  if (n.length === 1) return n[0];
  const and = style === "apa" && paren ? "&" : "and";
  if (n.length === 2) return `${n[0]} ${and} ${n[1]}`;
  if (style === "harvard" && n.length === 3) return `${n[0]}, ${n[1]} ${and} ${n[2]}`;
  return `${n[0]} et al.`;
}
function forms(c: Cite, l: CiteLine, style: Style) {
  const yr = c.ref.year ?? "n.d.";
  const pg = l.quote?.page ? `p. ${l.quote.page}` : null;
  const cap = l.text.charAt(0).toUpperCase() + l.text.slice(1);
  return {
    narrative: `${surnameText(c, style, false)} (${yr}${pg && style === "harvard" ? `, ${pg}` : ""}) ${l.verb} that ${l.text}${pg && style === "apa" ? ` (${pg})` : ""}.`,
    paren: `${cap} (${surnameText(c, style, true)}, ${yr}${pg ? `, ${pg}` : ""}).`,
    direct: l.quote?.check === "exact" ? `${surnameText(c, style, false)} (${yr}) wrote that "${l.quote.text.replace(/^["“]|["”]$/g, "")}" (p. ${l.quote.page}).` : null,
  };
}
function reference(c: Cite, style: Style) {
  const r = c.ref;
  const a = r.authors.length ? r.authors : r.surnames;
  const list = a.length <= 1 ? a.join("") : style === "apa" ? `${a.slice(0, -1).join(", ")}, & ${a[a.length - 1]}` : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`;
  const yr = r.year ?? "n.d.";
  const vol = r.volume ? `${r.volume}${r.issue ? `(${r.issue})` : ""}` : "";
  if (style === "apa") return `${list} (${yr}). ${r.title.replace(/\.$/, "")}. ${r.journal ? `${r.journal}${vol ? `, ${vol}` : ""}${r.pages ? `, ${r.pages}` : ""}.` : ""}${r.doi ? ` https://doi.org/${r.doi}` : ""}`.replace(/\s+/g, " ").trim();
  return `${list} (${yr}) '${r.title.replace(/\.$/, "")}', ${r.journal ? `${r.journal}${r.volume ? `, ${r.volume}` : ""}${r.issue ? `(${r.issue})` : ""}${r.pages ? `, pp. ${r.pages}` : ""}.` : ""}${r.doi ? ` doi:${r.doi}` : ""}`.replace(/\s+/g, " ").trim();
}

export function CiteSection({ id, initial, open }: { id: string; initial?: Cite; open: Open }) {
  const ai = useAi(initial, () => xrayCiteAction(id));
  const [style, setStyle] = useState<Style>("apa");
  const [form, setForm] = useState<"narrative" | "paren" | "direct">("narrative");
  const c = ai.data;
  return (
    <section>
      <Head id="cite" icon="quote" title="Cite it" sub="Sentences you can paste into your writing, faithful to the paper and with page numbers" />
      {!c ? (
        <Make icon="quote" title="Write the citation sentences" text="Ten or so statements from this paper (its claim, findings, numbers, method and limitations), each written in APA or Harvard style with the page it comes from, plus the reference-list entry." cta="Write them" wait="Writing…" busy={ai.busy} error={ai.error} onClick={ai.go} />
      ) : (
        <div className="card p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Pill on={style === "apa"} onClick={() => setStyle("apa")}>APA 7</Pill>
            <Pill on={style === "harvard"} onClick={() => setStyle("harvard")}>Harvard</Pill>
            <span className="mx-1 h-5 w-px bg-line" />
            <Pill on={form === "narrative"} onClick={() => setForm("narrative")}>Author first</Pill>
            <Pill on={form === "paren"} onClick={() => setForm("paren")}>In brackets</Pill>
            <Pill on={form === "direct"} onClick={() => setForm("direct")}>Direct quote</Pill>
          </div>
          <ul className="mt-4 flex flex-col divide-y divide-line">
            {c.lines.map((l, i) => {
              const f = forms(c, l, style);
              const text = form === "direct" ? f.direct : f[form];
              return (
                <li key={i} className="flex items-start gap-3 py-3">
                  <span className="mt-0.5 w-20 flex-none text-[11.5px] font-bold tracking-wide text-ink-muted uppercase">{KIND_LABEL[l.kind]}</span>
                  <div className="min-w-0 flex-1 text-[14.5px] leading-relaxed">
                    {text ?? <span className="text-ink-muted">No word-for-word quote for this one: use a paraphrase.</span>}
                    {l.quote && (
                      <button type="button" onClick={() => open({ label: KIND_LABEL[l.kind], quote: l.quote! })} className={`ml-1 text-[12px] font-bold ${l.quote.check === "missing" ? "text-amber-deep" : "text-green"}`}>
                        check p. {l.quote.page ?? "?"}{l.quote.check === "missing" ? " ?" : ""}
                      </button>
                    )}
                  </div>
                  {text && <Copy text={text} />}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 rounded-sm bg-parchment p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="text-[12px] font-bold tracking-wide text-green uppercase">Reference list entry</div>
              <Copy text={reference(c, style)} />
            </div>
            <p className="mt-1 text-[14px] leading-relaxed">{reference(c, style)}</p>
            <p className="mt-1 text-[12px] text-ink-muted">Taken from what the paper prints. Check the volume, issue and pages against the journal&apos;s page before you submit.</p>
          </div>
          <div className="mt-3 flex justify-end">
            <Copy text={c.lines.map((l) => (form === "direct" ? forms(c, l, style).direct : forms(c, l, style)[form])).filter(Boolean).join("\n\n") + `\n\n${reference(c, style)}`} label="Copy all" />
          </div>
        </div>
      )}
    </section>
  );
}

// ───────── borrow this method ─────────

const ROLE: Record<string, string> = { outcome: "Outcome", predictor: "Predictor", control: "Control", theme: "Theme", other: "Other" };

export function MethodSection({ id, initial, initialPlan, canRerun, open }: { id: string; initial?: Method; initialPlan?: Replicate; canRerun: boolean; open: Open }) {
  const ai = useAi(initial, () => xrayMethodAction(id));
  const m = ai.data;
  return (
    <section>
      <Head id="method" icon="clipboard" title="Borrow this method" sub="The instruments, measures, sample and analysis, ready to reuse" />
      {!m ? (
        <Make icon="clipboard" title="Open the method kit" text="The questionnaire or interview items (word for word where printed), how every variable was measured, the sample, the analysis steps, and the statistical model, with a plan to run the study in your own setting." cta="Open it" wait="Reading the method…" busy={ai.busy} error={ai.error} onClick={ai.go} />
      ) : (
        <div className="flex flex-col gap-4">
          {m.reuse.length > 0 && (
            <div className="card border-l-4 border-l-amber p-4">
              <div className="text-[12px] font-bold tracking-wide text-amber-deep uppercase">Worth borrowing</div>
              <ul className="mt-1.5 flex flex-col gap-1 text-[14.5px]">{m.reuse.map((r, i) => <li key={i} className="flex gap-2"><Icon name="star" size={14} className="mt-1 flex-none text-amber-deep" />{r}</li>)}</ul>
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card p-4">
              <h3 className="font-extrabold">Instruments</h3>
              {m.instruments.length ? (
                m.instruments.map((ins, i) => (
                  <details key={i} className="mt-3 rounded-sm border border-line bg-white p-3" open={i === 0}>
                    <summary className="cursor-pointer font-bold">{ins.name} <span className="text-[12px] font-normal text-ink-muted">· {ins.kind} · {ins.source}</span></summary>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-[14px]">
                      {ins.items.map((it, k) => (
                        <li key={k}>
                          {it.text}
                          {it.quote && <button type="button" onClick={() => open({ label: ins.name, quote: it.quote! })} className="ml-1 text-[12px] font-bold text-green">p. {it.quote.page ?? "?"}</button>}
                        </li>
                      ))}
                    </ol>
                    <div className="mt-2"><Copy text={`${ins.name} (${ins.source})\n${ins.items.map((it, k) => `${k + 1}. ${it.text}`).join("\n")}`} label="Copy items" /></div>
                  </details>
                ))
              ) : (
                <p className="mt-2 text-[14px] text-ink-muted">The paper doesn&apos;t print its instruments.</p>
              )}
            </div>
            <div className="card p-4">
              <h3 className="font-extrabold">How each variable was measured</h3>
              <ul className="mt-2 flex flex-col divide-y divide-line">
                {m.measures.map((v, i) => (
                  <li key={i} className="py-2 text-[14px]">
                    <div className="flex items-center gap-2"><b>{v.variable}</b><span className="rounded-full bg-parchment px-2 py-0.5 text-[11px] font-bold text-ink-muted">{ROLE[v.role]}</span></div>
                    <div className="text-ink-muted">{v.how}{v.quote && <button type="button" onClick={() => open({ label: v.variable, quote: v.quote! })} className="ml-1 text-[12px] font-bold text-green">p. {v.quote.page ?? "?"}</button>}</div>
                  </li>
                ))}
              </ul>
              <div className="mt-3 rounded-sm bg-parchment p-3 text-[14px]">
                <b>Sample:</b> {m.sample.size} {m.sample.unit}. {m.sample.how}
              </div>
              {m.analysis.length > 0 && (
                <>
                  <h4 className="mt-3 text-[12px] font-bold tracking-wide text-green uppercase">Analysis</h4>
                  <ol className="mt-1 list-decimal space-y-1 pl-5 text-[14px]">{m.analysis.map((a, i) => <li key={i}>{a}</li>)}</ol>
                </>
              )}
            </div>
          </div>
          {m.model && <Rerun id={id} model={m.model} canRerun={canRerun} />}
          <ReplicatePlan id={id} initial={initialPlan} />
        </div>
      )}
    </section>
  );
}

function Rerun({ id, model, canRerun }: { id: string; model: NonNullable<Method["model"]>; canRerun: boolean }) {
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div id="rerun" className="card scroll-mt-16 border-2 border-green p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[12px] font-bold tracking-wide text-green uppercase"><Icon name="chart" size={14} /> Rerun it with your data</div>
          <h3 className="mt-1 text-lg font-extrabold">{model.method}</h3>
        </div>
        {canRerun && (
          <button
            type="button"
            className="btn-primary min-h-10 px-4 text-sm"
            disabled={busy}
            onClick={() =>
              start(async () => {
                const r = await xrayRerunAction(id);
                if (r?.error) setError(r.error);
              })
            }
          >
            {busy ? "Opening…" : "Open in the Statistics Assistant"}
          </button>
        )}
      </div>
      <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-[14px] sm:grid-cols-[auto_1fr]">
        <dt className="font-bold text-ink-muted">Outcome</dt>
        <dd>{model.outcome}</dd>
        {model.predictors.length > 0 && <><dt className="font-bold text-ink-muted">Predictors</dt><dd>{model.predictors.join(" · ")}</dd></>}
        {model.controls.length > 0 && <><dt className="font-bold text-ink-muted">Controls</dt><dd>{model.controls.join(" · ")}</dd></>}
      </dl>
      <div className="mt-3 flex items-start gap-2 rounded-sm bg-parchment p-3 text-[14px]">
        <span className="min-w-0 flex-1"><b>In plain words:</b> {model.instruction}</span>
        <Copy text={model.instruction} />
      </div>
      {model.notes && <p className="mt-2 text-[13px] text-ink-muted"><b>Watch out for:</b> {model.notes}</p>}
      <p className="mt-2 text-[13px] text-ink-muted">Upload your dataset in the Statistics Assistant and its setup starts filled in with this model. It matches their variables to yours and runs it, with Stata-style output.</p>
      {error && <p className="mt-1 text-[13px] text-red-700">{error}</p>}
    </div>
  );
}

function ReplicatePlan({ id, initial }: { id: string; initial?: Replicate }) {
  const [plan, setPlan] = useState<Replicate | undefined>(initial);
  const [where, setWhere] = useState(initial?.setting ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const go = () => {
    if (where.trim().length < 3) return setError("Say where you'd run it first.");
    start(async () => {
      setError(null);
      const r = await xrayReplicateAction(id, where);
      if ("ok" in r) setPlan(r.ok);
      else setError(r.error);
    });
  };
  return (
    <div className="card p-4 sm:p-5">
      <h3 className="flex items-center gap-2 font-extrabold"><Icon name="globe" size={16} className="text-green" /> Run this study somewhere else</h3>
      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <input value={where} onChange={(e) => { setWhere(e.target.value); setError(null); }} maxLength={300} placeholder="Farming households in the Upper East Region of Ghana" className="field flex-1" />
        <button className="btn-primary min-h-10 px-4 text-sm" disabled={busy}>{busy ? "Planning…" : plan ? "Plan again" : "Make the plan"}</button>
      </form>
      {error && <p className="mt-1 text-[13px] text-red-700">{error}</p>}
      {plan && (
        <div className="mt-4">
          <p className="text-[13px] text-ink-muted">For: {plan.setting}</p>
          <ol className="mt-2 flex flex-col gap-2">
            {plan.steps.map((st, i) => (
              <li key={i} className="flex gap-3">
                <span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-green text-[12px] font-extrabold text-white">{i + 1}</span>
                <div className="text-[14.5px]"><b>{st.title}.</b> {st.text}</div>
              </li>
            ))}
          </ol>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {plan.adapt.length > 0 && <div className="rounded-sm bg-parchment p-3 text-[14px]"><b className="text-green">Adapt for your setting</b><ul className="mt-1 list-disc space-y-1 pl-5">{plan.adapt.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
            {plan.risks.length > 0 && <div className="rounded-sm bg-amber-tint/50 p-3 text-[14px]"><b className="text-amber-deep">Watch out for</b><ul className="mt-1 list-disc space-y-1 pl-5">{plan.risks.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
          </div>
          <div className="mt-2"><Copy text={`Plan to run "${plan.setting}"\n\n${plan.steps.map((s, i) => `${i + 1}. ${s.title}: ${s.text}`).join("\n")}\n\nAdapt:\n${plan.adapt.map((a) => `- ${a}`).join("\n")}\n\nRisks:\n${plan.risks.map((a) => `- ${a}`).join("\n")}`} label="Copy the plan" /></div>
        </div>
      )}
    </div>
  );
}

// ───────── viva practice ─────────

type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };

export function VivaSection({ id, initial }: { id: string; initial?: { questions: VivaQ[] } }) {
  const ai = useAi(initial, () => xrayVivaAction(id));
  const qs = ai.data?.questions ?? [];
  const [n, setN] = useState(0);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [marks, setMarks] = useState<Record<number, VivaMark>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [listening, setListening] = useState(false);
  const rec = useRef<SpeechRec | null>(null);
  const canSpeak = typeof window !== "undefined" && ("webkitSpeechRecognition" in window || "SpeechRecognition" in window);
  const q = qs[n];
  const total = Object.values(marks).reduce((s, m) => s + m.score, 0);
  const done = Object.keys(marks).length;

  const say = (text: string) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-GB";
    u.rate = 0.98;
    window.speechSynthesis.speak(u);
  };
  const listen = () => {
    if (listening) return rec.current?.stop();
    const W = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const C = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!C) return;
    const r = new C();
    r.lang = "en-US";
    r.interimResults = true;
    r.continuous = true;
    const before = answers[n] ? `${answers[n]} ` : "";
    r.onresult = (e) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      setAnswers((a) => ({ ...a, [n]: before + t }));
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  };
  const mark = () => {
    const a = (answers[n] ?? "").trim();
    if (a.length < 5) return setError("Write or say an answer first.");
    rec.current?.stop();
    start(async () => {
      setError(null);
      const r = await xrayMarkAction(id, n, a);
      if ("ok" in r) setMarks((m) => ({ ...m, [n]: r.ok }));
      else setError(r.error);
    });
  };

  return (
    <section>
      <Head id="viva" icon="message" title="Viva practice" sub="An examiner asks; you answer by voice or text; your answer is marked against the paper" />
      {!qs.length ? (
        <Make icon="message" title="Start the viva" text="Eight examiner questions on this paper, from its aim to its weaknesses and how it would work elsewhere. Answer each by speaking or typing, and get a mark out of 3 with what you got right, what you missed, and the page to reread." cta="Start" wait="Preparing the questions…" busy={ai.busy} error={ai.error} onClick={ai.go} />
      ) : (
        <div className="card p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {qs.map((_, i) => {
              const m = marks[i];
              const tone = !m ? (i === n ? "bg-green text-white" : "bg-parchment text-ink-muted") : m.score >= 2 ? "bg-green-tint text-green" : m.score === 1 ? "bg-amber-tint text-amber-deep" : "bg-red-50 text-red-800";
              return <button key={i} type="button" onClick={() => { setN(i); setError(null); }} className={`grid h-8 w-8 place-items-center rounded-full text-[13px] font-extrabold ${tone} ${i === n ? "ring-2 ring-green ring-offset-1" : ""}`}>{i + 1}</button>;
            })}
            {done > 0 && <span className="ml-auto text-[14px] font-bold">{total} of {done * 3} points</span>}
          </div>
          {q && (
            <div className="mt-4">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-green-deep text-white"><Icon name="user" size={18} /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[11.5px] font-bold tracking-wide text-ink-muted uppercase">Examiner · {q.kind}</div>
                  <p className="text-[17px] leading-snug font-bold">{q.q}</p>
                  <button type="button" onClick={() => say(q.q)} className="mt-1 inline-flex items-center gap-1 text-[13px] font-bold text-green"><Icon name="headphones" size={13} /> Hear the question</button>
                </div>
              </div>
              <textarea
                value={answers[n] ?? ""}
                onChange={(e) => { setAnswers({ ...answers, [n]: e.target.value }); setError(null); }}
                placeholder={canSpeak ? "Type your answer, or press Speak and answer out loud" : "Type your answer"}
                className="field mt-3 min-h-[120px] leading-relaxed"
                maxLength={3000}
              />
              {error && <p className="mt-1 text-[13px] text-red-700">{error}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {canSpeak && (
                  <button type="button" onClick={listen} className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-sm font-bold ${listening ? "bg-red-600 text-white" : "border border-green text-green"}`}>
                    <Icon name="mic" size={15} /> {listening ? "Stop" : "Speak"}
                  </button>
                )}
                <button type="button" className="btn-primary min-h-10 px-4 text-sm" disabled={busy} onClick={mark}>{busy ? "Marking…" : marks[n] ? "Mark again" : "Mark my answer"}</button>
                {n < qs.length - 1 && <button type="button" onClick={() => { setN(n + 1); setError(null); }} className="ml-auto font-bold text-green">Next question →</button>}
              </div>
              {marks[n] && <MarkCard m={marks[n]} id={id} keyPoints={q.key} />}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function MarkCard({ m, id, keyPoints }: { m: VivaMark; id: string; keyPoints: string[] }) {
  const [show, setShow] = useState(false);
  const label = ["Not yet", "Partly there", "Good", "Excellent"][m.score];
  const tone = m.score >= 2 ? "border-green bg-green-tint/40" : m.score === 1 ? "border-amber bg-amber-tint/40" : "border-red-300 bg-red-50";
  return (
    <div className={`mt-4 rounded-md border-2 p-4 ${tone}`}>
      <div className="flex items-center gap-2">
        <span className="text-2xl font-extrabold">{m.score}/3</span>
        <span className="font-bold">{label}</span>
      </div>
      <p className="mt-1 text-[14.5px]">{m.verdict}</p>
      <div className="mt-2 grid gap-2 text-[14px] sm:grid-cols-2">
        {m.good.length > 0 && <ul className="flex flex-col gap-1">{m.good.map((g, i) => <li key={i} className="flex gap-1.5"><Icon name="check" size={14} className="mt-1 flex-none text-green" />{g}</li>)}</ul>}
        {m.missing.length > 0 && <ul className="flex flex-col gap-1">{m.missing.map((g, i) => <li key={i} className="flex gap-1.5"><Icon name="x" size={14} className="mt-1 flex-none text-red-700" />{g}</li>)}</ul>}
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-[13px]">
        {m.page && <a href={`/api/xray/${id}#page=${m.page}`} target="_blank" rel="noreferrer" className="font-bold text-green">Reread p. {m.page} ↗</a>}
        <button type="button" onClick={() => setShow(!show)} className="font-bold text-green">{show ? "Hide" : "Show"} what a strong answer covers</button>
      </div>
      {show && <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px]">{keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>}
    </div>
  );
}
