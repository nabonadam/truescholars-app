"use client";

import { analytics } from "@heycatch/sdk";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { intakeApproveAction, intakeDraftAction, intakeOpenOlsAction, intakeOpenWorkspaceAction, intakeRemoveDocAction, intakeSaveAction } from "@/app/actions/stats";
import { Icon, type IconName } from "@/components/Icons";
import { PURPOSES, STEPS, LAST_STEP, planSteps, stepProblem, type DocKind, type Intake as IntakeT, type Purpose } from "@/lib/statsIntake";

type Doc = { id: string; kind: DocKind; fileName: string; size: number; readable: boolean };
type Plan = { id: string; status: string; commands: string[]; explanation: string | null; mode: string } | null;
type Var = { name: string; label: string };

const ACCEPT = ".pdf,.docx,.xlsx,.txt,.md,.csv,.rtf,.jpg,.jpeg,.png,.webp";

export function Intake(props: {
  session: { id: string; title: string; fileName: string; nObs: number; nVars: number };
  variables: Var[];
  intake: IntakeT;
  docs: Doc[];
  plan: Plan;
  aiEnabled: boolean;
  canRun: boolean;
}) {
  const { session, variables, docs, plan, canRun } = props;
  const router = useRouter();
  const [intake, setIntake] = useState<IntakeT>(props.intake);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const step = intake.step ?? 0;

  // the server fills findings and suggested variables after a document upload
  const serverKey = JSON.stringify(props.intake);
  useEffect(() => setIntake(JSON.parse(serverKey) as IntakeT), [serverKey]);
  useEffect(() => {
    analytics.trackEvent("stats_intake_step", { step: STEPS[step], purpose: intake.purpose ?? null, source: intake.source ?? null });
    window.scrollTo({ top: 0 });
  }, [step]);

  const set = (patch: Partial<IntakeT>) => setIntake((i) => ({ ...i, ...patch }));
  const save = (patch: Partial<IntakeT>, after?: () => void) => {
    setError(null);
    start(async () => {
      const r = await intakeSaveAction(session.id, patch as Record<string, unknown>);
      if (r?.error) return setError(r.error);
      if (r?.intake) setIntake(r.intake);
      after?.();
      router.refresh();
    });
  };
  const fields = (i: IntakeT) => ({ purpose: i.purpose, purposeOther: i.purposeOther, source: i.source, sourceName: i.sourceName, collected: i.collected, mode: i.mode, researchQuestion: i.researchQuestion, outcome: i.outcome, predictors: i.predictors, controls: i.controls, notes: i.notes, description: i.description });
  const go = (to: number) => {
    if (to > step) {
      const problem = stepProblem(intake, step, docs);
      if (problem) return setError(problem);
    }
    save({ ...fields(intake), step: to });
  };

  return (
    <div className="bg-parchment pb-16">
      <div className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-[980px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <Link href="/tools/stats" className="grid h-9 w-9 place-items-center rounded-full text-ink-muted no-underline hover:bg-parchment" aria-label="All sessions">
            <span className="text-xl leading-none">‹</span>
          </Link>
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-[17px] font-bold">{session.title}</div>
            <div className="text-[13px] text-ink-muted">{session.fileName} · {session.nObs.toLocaleString()} rows · {session.nVars} variables</div>
          </div>
        </div>
      </div>

      <ol className="mx-auto flex max-w-[980px] flex-wrap items-center justify-center gap-x-2 gap-y-2 px-4 pt-6" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={`grid h-7 w-7 place-items-center rounded-full border text-[13px] font-bold ${i < step ? "border-green bg-green text-white" : i === step ? "border-amber bg-amber text-ink" : "border-line bg-white text-ink-muted"}`} aria-current={i === step ? "step" : undefined}>
              {i < step ? <Icon name="check" size={14} /> : i + 1}
            </span>
            <span className={`text-sm ${i === step ? "font-bold text-ink" : i < step ? "text-ink" : "text-ink-muted"}`}>{s}</span>
            {i < STEPS.length - 1 && <span className={`mx-1 hidden h-0.5 w-6 sm:block ${i < step ? "bg-green" : "bg-line"}`} />}
          </li>
        ))}
      </ol>

      <div className="mx-auto mt-5 max-w-[820px] px-3 sm:px-6">
        <div className="rounded-[28px] border border-line bg-white p-5 sm:p-9">
          {step === 0 && <PurposeStep intake={intake} set={set} />}
          {step === 1 && <SourceStep intake={intake} set={set} />}
          {step === 2 && <DocsStep intake={intake} set={set} docs={docs} sessionId={session.id} onChange={() => router.refresh()} aiEnabled={props.aiEnabled} />}
          {step === 3 && <VariablesStep intake={intake} set={set} variables={variables} />}
          {step === 4 && <ReviewStep intake={intake} docs={docs} plan={plan} sessionId={session.id} canRun={canRun} aiEnabled={props.aiEnabled} onEdit={(s) => go(s)} />}

          {error && <p role="alert" className="mt-5 rounded-sm bg-amber-tint px-4 py-3 text-[14.5px] text-ink">{error}</p>}

          {step < LAST_STEP && (
            <div className="mt-7 flex items-center justify-between border-t border-line pt-5">
              {step > 0 ? <button type="button" className="btn-outline" disabled={busy} onClick={() => go(step - 1)}>Back</button> : <span />}
              <button type="button" className="btn-primary" disabled={busy} onClick={() => go(step + 1)}>
                {busy ? "Saving…" : step === 3 ? "Review →" : "Continue →"}
              </button>
            </div>
          )}
          {step === LAST_STEP && (
            <div className="mt-7 border-t border-line pt-5">
              <button type="button" className="btn-outline" disabled={busy} onClick={() => go(3)}>Back</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ───────── steps ─────────

function Head({ step, title, sub }: { step: number; title: string; sub: string }) {
  return (
    <div className="mb-6">
      <div className="eyebrow">Step {step + 1} of {STEPS.length}</div>
      <h1 className="mt-2 font-display text-[28px] leading-tight font-extrabold tracking-tight sm:text-[32px]">{title}</h1>
      <p className="mt-2 text-[15.5px] leading-relaxed text-ink-muted">{sub}</p>
    </div>
  );
}

function Choice({ icon, title, sub, selected, onClick }: { icon: IconName; title: string; sub: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onClick} className={`flex w-full items-center gap-4 rounded-[20px] p-4 text-left transition-colors ${selected ? "border-2 border-green bg-green-tint" : "border border-line bg-white hover:border-green/50"}`}>
      <span className={`grid h-11 w-11 flex-none place-items-center rounded-xl ${selected ? "bg-white" : "bg-green-tint"} text-green`}><Icon name={icon} size={22} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16.5px] font-bold">{title}</span>
        <span className="mt-0.5 block text-[14px] leading-snug text-ink-muted">{sub}</span>
      </span>
      <span className={`grid h-[22px] w-[22px] flex-none place-items-center rounded-full border-2 ${selected ? "border-green" : "border-line"}`}>{selected && <span className="h-2.5 w-2.5 rounded-full bg-green" />}</span>
    </button>
  );
}

function Tag({ kind }: { kind: "req" | "rec" | "opt" }) {
  const t = { req: ["Required", "bg-green text-white"], rec: ["Highly recommended", "bg-amber-tint text-amber-deep"], opt: ["Optional", "border border-line bg-parchment text-ink-muted"] }[kind];
  return <span className={`ml-2 rounded-full px-2.5 py-0.5 text-[12px] font-bold ${t[1]}`}>{t[0]}</span>;
}

type StepProps = { intake: IntakeT; set: (p: Partial<IntakeT>) => void };

const PURPOSE_ICONS: Record<Purpose, IconName> = { thesis: "cap", paper: "book", organisation: "briefcase", other: "pen" };
const PURPOSE_SUBS: Record<Purpose, string> = {
  thesis: "Results chapter, tables and an explanation you can defend.",
  paper: "Journal-ready results and tables.",
  organisation: "A report for an NGO, business or government team.",
  other: "Tell us in your own words.",
};

function PurposeStep({ intake, set }: StepProps) {
  return (
    <>
      <Head step={0} title="What do you want to do with your data?" sub="This helps us set up the right analysis and the right kind of write-up." />
      <div role="radiogroup" aria-label="Purpose" className="space-y-2.5">
        {(Object.keys(PURPOSES) as Purpose[]).map((p) => (
          <Choice key={p} icon={PURPOSE_ICONS[p]} title={PURPOSES[p]} sub={PURPOSE_SUBS[p]} selected={intake.purpose === p} onClick={() => set({ purpose: p })} />
        ))}
      </div>
      {intake.purpose === "other" && (
        <div className="mt-5">
          <label className="label" htmlFor="purposeOther">What do you want to do?</label>
          <input id="purposeOther" className="field" maxLength={300} value={intake.purposeOther ?? ""} onChange={(e) => set({ purposeOther: e.target.value })} placeholder="e.g. Compare two years of school results for our district" />
        </div>
      )}
    </>
  );
}

function SourceStep({ intake, set }: StepProps) {
  return (
    <>
      <Head step={1} title="How was your data collected?" sub="Secondary data comes from someone else, such as DHS, GLSS or a ministry. Primary data you collected yourself, or had collected for you." />
      <div role="radiogroup" aria-label="How the data was collected" className="space-y-2.5">
        <Choice icon="layers" title="Secondary data" sub="From an existing source, e.g. a national survey, the World Bank or a company database." selected={intake.source === "secondary"} onClick={() => set({ source: "secondary" })} />
        <Choice icon="clipboard" title="Primary data" sub="I collected the data myself, or had it collected for me." selected={intake.source === "primary"} onClick={() => set({ source: "primary" })} />
      </div>
    </>
  );
}

function DocsStep({ intake, set, docs, sessionId, onChange, aiEnabled }: StepProps & { docs: Doc[]; sessionId: string; onChange: () => void; aiEnabled: boolean }) {
  const primary = intake.source === "primary";
  const kind: DocKind = primary ? "INSTRUMENT" : "CODEBOOK";
  const mine = docs.filter((d) => d.kind === kind);
  return (
    <>
      {primary ? (
        <Head step={2} title="Upload your questionnaire or interview guide" sub="Because you collected this data, the instrument is the only record of what each question asked and how answers were coded. We need it before we analyse anything." />
      ) : (
        <Head step={2} title="Tell us about your secondary data" sub="We don't guess what your variables mean. The codebook tells us exactly." />
      )}
      {!primary && (
        <div className="mb-6">
          <label className="label" htmlFor="sourceName">Where does the data come from?<Tag kind="req" /></label>
          <input id="sourceName" className="field" maxLength={200} value={intake.sourceName ?? ""} onChange={(e) => set({ sourceName: e.target.value })} placeholder="e.g. Ghana Demographic and Health Survey 2022 (DHS)" />
        </div>
      )}
      <div className="label">{primary ? "Survey instrument or interview guide" : "Codebook or metadata"}<Tag kind={primary ? "req" : "rec"} /></div>
      <Uploader sessionId={sessionId} kind={kind} onDone={onChange} hint={primary ? "Word, PDF, Excel or text, a Google Forms or KoboToolbox export, or photos of a paper questionnaire (add one photo per page)" : "PDF, Word, Excel or text, e.g. the DHS recode manual or a variable list"} />
      {mine.length > 0 && (
        <ul className="mt-3 space-y-2">
          {mine.map((d) => <DocRow key={d.id} doc={d} sessionId={sessionId} onChange={onChange} />)}
        </ul>
      )}
      {intake.findings && intake.findings.summary.length > 0 && mine.length > 0 && (
        <div className="mt-5 rounded-[20px] bg-parchment p-5">
          <div className="text-[15px] font-bold">What we found</div>
          <ul className="mt-2.5 space-y-2">
            {intake.findings.summary.map((s, i) => (
              <li key={i} className="flex gap-2.5 text-[14.5px] leading-snug"><Icon name="check" size={18} className="mt-0.5 flex-none text-green" />{s}</li>
            ))}
          </ul>
        </div>
      )}
      {mine.length > 0 && !intake.findings && aiEnabled && mine.some((d) => d.readable) && (
        <p className="mt-4 text-[14px] text-ink-muted">Reading your document against your data… this takes a few seconds. <button type="button" className="font-bold text-green underline" onClick={onChange}>Refresh</button></p>
      )}
      {primary && (
        <div className="mt-6">
          <label className="label" htmlFor="collected">When and where was it collected?<Tag kind="opt" /></label>
          <input id="collected" className="field" maxLength={300} value={intake.collected ?? ""} onChange={(e) => set({ collected: e.target.value })} placeholder="e.g. 412 households in Bawku and Keta, March to May 2026" />
        </div>
      )}
      {!primary && mine.length === 0 && (
        <p className="mt-5 rounded-sm bg-amber-tint px-4 py-3 text-[14.5px] leading-relaxed">
          <b>No codebook?</b> You can continue. We will rely on the variable names and labels in your file, and we will tell you whenever a result depends on how a code was interpreted.
        </p>
      )}
    </>
  );
}

function Uploader({ sessionId, kind, onDone, hint }: { sessionId: string; kind: DocKind; onDone: () => void; hint: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ name: string; pct: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const send = async (files: File[]) => {
    setErr(null);
    for (const f of files) {
      setState({ name: f.name, pct: 0 });
      const e = await new Promise<string | null>((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", `/api/stats/${sessionId}/documents?kind=${kind}`);
        xhr.setRequestHeader("x-file-name", encodeURIComponent(f.name));
        xhr.upload.onprogress = (ev) => ev.lengthComputable && setState({ name: f.name, pct: Math.round((ev.loaded / ev.total) * 100) });
        xhr.onload = () => {
          let body: { error?: string } = {};
          try {
            body = JSON.parse(xhr.responseText);
          } catch {}
          resolve(xhr.status === 200 ? null : body.error ?? "The upload did not finish. Try again.");
        };
        xhr.onerror = () => resolve("The connection dropped during the upload. Try again.");
        xhr.send(f);
      });
      if (e) {
        setErr(`${f.name}: ${e}`);
        break;
      }
    }
    setState(null);
    onDone();
  };

  return (
    <div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void send([...e.dataTransfer.files]); }}
        disabled={!!state}
        className={`flex w-full flex-col items-center gap-2 rounded-[20px] border-2 border-dashed p-6 text-center transition-colors ${over ? "border-green bg-green-tint" : "border-line bg-parchment hover:border-green/50"}`}
      >
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-green-tint text-green"><Icon name="upload" size={22} /></span>
        {state ? (
          <span className="text-[15px] font-bold">{state.pct < 100 ? `Uploading ${state.name}… ${state.pct}%` : `Reading ${state.name}… photos and scans take up to a minute`}</span>
        ) : (
          <span className="text-[16px] font-bold">Drop your file here, or <span className="text-green underline">choose a file</span></span>
        )}
        <span className="text-[13px] text-ink-muted">{hint}</span>
      </button>
      <input ref={input} type="file" accept={ACCEPT} multiple className="hidden" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void send(f); }} />
      {err && <p role="alert" className="mt-2 text-[14px] text-amber-deep">{err}</p>}
    </div>
  );
}

function DocRow({ doc, sessionId, onChange }: { doc: Doc; sessionId: string; onChange: () => void }) {
  const [busy, start] = useTransition();
  return (
    <li className="flex items-center gap-3 rounded-[16px] border border-line bg-green-tint px-4 py-3">
      <Icon name="clipboard" size={20} className="flex-none text-green" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-bold">{doc.fileName}</div>
        <div className="text-[13px] text-ink-muted">{doc.readable ? "Uploaded and read" : "Uploaded · we couldn't read the text, so a person may need to check it"}</div>
      </div>
      <button type="button" disabled={busy} onClick={() => start(async () => { await intakeRemoveDocAction(sessionId, doc.id); onChange(); })} className="grid h-9 w-9 place-items-center rounded-full text-ink-muted hover:bg-white" aria-label={`Remove ${doc.fileName}`}>
        <Icon name="x" size={18} />
      </button>
    </li>
  );
}

function VarPicker({ label, desc, value, onChange, variables, taken }: { label: string; desc: string; value: string[]; onChange: (v: string[]) => void; variables: Var[]; taken: Set<string> }) {
  const byName = new Map(variables.map((v) => [v.name, v]));
  const id = `pick-${label.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <div className="grid gap-2 border-b border-line py-4 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
      <div>
        <div className="text-[15px] font-bold">{label}</div>
        <div className="text-[13px] leading-snug text-ink-muted">{desc}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {value.map((n) => (
          <span key={n} className="inline-flex items-center gap-1 rounded-full bg-green-tint py-1 pr-1.5 pl-3 text-[13.5px] font-bold text-green">
            {n}{byName.get(n)?.label ? <span className="max-w-[220px] truncate font-normal text-ink-muted">· {byName.get(n)?.label}</span> : null}
            <button type="button" onClick={() => onChange(value.filter((x) => x !== n))} className="grid h-6 w-6 place-items-center rounded-full hover:bg-white" aria-label={`Remove ${n}`}><Icon name="x" size={14} /></button>
          </span>
        ))}
        <label htmlFor={id} className="sr-only">Add to {label}</label>
        <select id={id} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])} className="rounded-full border border-dashed border-line bg-white px-3 py-1.5 text-[13.5px] font-bold text-ink-muted">
          <option value="">+ Add a variable</option>
          {variables.filter((v) => !value.includes(v.name) && !taken.has(v.name)).map((v) => (
            <option key={v.name} value={v.name}>{v.name}{v.label ? `: ${v.label.slice(0, 60)}` : ""}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

function VariablesStep({ intake, set, variables }: StepProps & { variables: Var[] }) {
  if (intake.mode === "describe") {
    return (
      <>
        <Head step={3} title="Just tell us what you want to do" sub="No need to know the terms. Write it the way you would explain it to a friend or your supervisor, with as much detail as you can." />
        <label className="label" htmlFor="description">What do you want to find out?<Tag kind="req" /></label>
        <textarea id="description" className="field min-h-[170px] leading-relaxed" maxLength={4000} value={intake.description ?? ""} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. I want to know whether the stress farmers feel about their livelihood makes them want to move away. Stress is the questions in section C. My supervisor said I should consider age, sex and household size, and compare the two districts." />
        <div className="mt-5 rounded-[20px] bg-parchment p-5">
          <div className="text-[15px] font-bold">Helpful things to mention</div>
          <ul className="mt-2.5 space-y-1.5">
            {["What you want to explain or compare", "What you think affects it", "Groups or places you want to compare", "Anything your supervisor or client asked for"].map((t) => (
              <li key={t} className="flex gap-2.5 text-[14.5px]"><Icon name="check" size={18} className="mt-0.5 flex-none text-green" />{t}</li>
            ))}
          </ul>
        </div>
        <p className="mt-5 rounded-sm bg-green-tint px-4 py-3 text-[14.5px] leading-relaxed">
          <b>Nothing runs yet.</b> Next you see the plan we draft from your words and your documents. You approve it, or change it, before we start.{" "}
          <button type="button" className="font-bold text-green underline" onClick={() => set({ mode: "form" })}>I&apos;d rather fill in the variables myself</button>
        </p>
      </>
    );
  }
  const roles = { outcome: intake.outcome ?? [], predictors: intake.predictors ?? [], controls: intake.controls ?? [] };
  const others = (k: keyof typeof roles) => new Set(Object.entries(roles).filter(([r]) => r !== k).flatMap(([, v]) => v));
  return (
    <>
      <Head step={3} title="How did you conceptualise your variables?" sub={intake.findings ? "We suggested these from your documents. Check them, remove anything that's wrong, and add what's missing." : "Tell us which variables play which part. Choose them from your data."} />
      <button type="button" onClick={() => set({ mode: "describe" })} className="mb-6 flex w-full items-center gap-4 rounded-[20px] bg-amber-tint p-4 text-left">
        <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-white text-amber-deep"><Icon name="pen" size={22} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-bold">Sounds confusing? Just tell us what you want to do</span>
          <span className="mt-0.5 block text-[14px] leading-snug">Describe it in your own words, with as much detail as you can. We draft a plan for you to check and approve before anything runs.</span>
        </span>
        <span className="hidden flex-none text-[15px] font-bold text-amber-deep sm:block">Describe it instead →</span>
      </button>
      <label className="label" htmlFor="rq">Your research question or objectives</label>
      <textarea id="rq" className="field min-h-[80px]" maxLength={600} value={intake.researchQuestion ?? ""} onChange={(e) => set({ researchQuestion: e.target.value })} placeholder="e.g. How does livelihood stress shape households' plans to stay or move?" />
      <div className="mt-3">
        <VarPicker label="Outcome" desc="What you want to explain" value={roles.outcome} onChange={(v) => set({ outcome: v })} variables={variables} taken={others("outcome")} />
        <VarPicker label="Main predictors" desc="What you think affects it" value={roles.predictors} onChange={(v) => set({ predictors: v })} variables={variables} taken={others("predictors")} />
        <VarPicker label="Controls" desc="Things to hold constant" value={roles.controls} onChange={(v) => set({ controls: v })} variables={variables} taken={others("controls")} />
      </div>
      <div className="mt-5">
        <label className="label" htmlFor="notes">Anything else we should know about how you defined them?<Tag kind="opt" /></label>
        <textarea id="notes" className="field min-h-[70px]" maxLength={1000} value={intake.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} placeholder="e.g. Stress is the average of Q14a to Q14f; I use the aspiration-capability framework" />
      </div>
    </>
  );
}

function ReviewStep({ intake, docs, plan, sessionId, canRun, aiEnabled, onEdit }: { intake: IntakeT; docs: Doc[]; plan: Plan; sessionId: string; canRun: boolean; aiEnabled: boolean; onEdit: (step: number) => void }) {
  const [busy, start] = useTransition();
  const [what, setWhat] = useState<"draft" | "run" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const rows: [string, string, number][] = [
    ["Purpose", intake.purpose === "other" ? intake.purposeOther ?? "" : intake.purpose ? PURPOSES[intake.purpose] : "", 0],
    ["Data", intake.source === "primary" ? `Primary${intake.collected ? ` · ${intake.collected}` : ""}` : `Secondary${intake.sourceName ? ` · ${intake.sourceName}` : ""}`, 1],
    [intake.source === "primary" ? "Questionnaire" : "Codebook", docs.map((d) => d.fileName).join(", ") || "None uploaded", 2],
  ];
  if (intake.mode === "describe") rows.push(["What you want to do", intake.description ?? "", 3]);
  else {
    if (intake.researchQuestion) rows.push(["Research question", intake.researchQuestion, 3]);
    rows.push(["Outcome", (intake.outcome ?? []).join(", ") || "Not chosen", 3]);
    if (intake.predictors?.length) rows.push(["Predictors", intake.predictors.join(", "), 3]);
    if (intake.controls?.length) rows.push(["Controls", intake.controls.join(", "), 3]);
  }
  const steps = plan ? planSteps(plan.commands) : [];
  const draft = () => {
    setError(null);
    setWhat("draft");
    start(async () => {
      const r = await intakeDraftAction(sessionId);
      if (r?.error) setError(r.error);
      else analytics.trackEvent("stats_plan_drafted", { purpose: intake.purpose ?? null, source: intake.source ?? null, mode: intake.mode ?? "form" });
      router.refresh();
    });
  };
  const approve = () => {
    if (!plan) return;
    setError(null);
    setWhat("run");
    analytics.trackEvent("stats_plan_approved", { purpose: intake.purpose ?? null, source: intake.source ?? null, mode: intake.mode ?? "form" });
    start(async () => {
      const r = await intakeApproveAction(sessionId, plan.id);
      if (r?.error) setError(r.error);
    });
  };
  return (
    <>
      <Head step={4} title="Here's what we understood" sub="Check this once. Every analysis and write-up will be built on it." />
      <dl>
        {rows.map(([k, v, s]) => (
          <div key={k} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-3 text-[15px] sm:grid-cols-[180px_minmax(0,1fr)_auto]">
            <dt className="text-ink-muted">{k}</dt>
            <dd className="order-3 col-span-2 font-medium break-words sm:order-none sm:col-span-1">{v}</dd>
            <button type="button" onClick={() => onEdit(s)} className="text-[14px] font-bold text-green underline">Edit</button>
          </div>
        ))}
      </dl>

      {canRun && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-line p-4 text-[15px]">
          <span>
            <b>Know you want a linear regression (OLS)?</b> <span className="text-ink-muted">The OLS analyst takes you through it step by step, with you approving each stage.</span>
          </span>
          <button type="button" className="btn-outline" disabled={busy} onClick={() => start(() => void intakeOpenOlsAction(sessionId))}>
            Use the OLS analyst
          </button>
        </div>
      )}

      {!canRun ? (
        <p className="mt-6 rounded-[20px] bg-green px-5 py-4 text-[15px] text-white">
          <b>Your free trial has ended.</b> Your answers are saved. <Link href="/tools/stats/upgrade" className="font-bold text-amber">Upgrade</Link> to draft and run your plan.
        </p>
      ) : !aiEnabled ? (
        <div className="mt-6 rounded-[20px] bg-parchment p-5 text-[15px]">
          Drafting plans isn&apos;t switched on yet. You can still run your analysis yourself in the workspace.
          <button type="button" className="btn-primary mt-3" onClick={() => start(() => void intakeOpenWorkspaceAction(sessionId))}>Open my workspace</button>
        </div>
      ) : !plan || plan.status === "CANCELLED" ? (
        <div className="mt-6 rounded-[20px] bg-green p-5 text-white sm:p-6">
          <div className="text-[13px] font-bold tracking-[0.08em] text-amber uppercase">Next: your analysis plan</div>
          <p className="mt-2 text-[15px] leading-relaxed text-on-green-muted">We draft a step-by-step plan from your answers and documents. Nothing runs until you approve it.</p>
          <button type="button" className="btn-amber mt-4" disabled={busy} onClick={draft}>{busy && what === "draft" ? "Drafting your plan… about 30 seconds" : "Draft my plan"}</button>
        </div>
      ) : plan.status === "CLARIFY" ? (
        <div className="mt-6 rounded-[20px] bg-amber-tint p-5 text-[15px] leading-relaxed">
          <div className="font-bold">We need one more detail</div>
          <p className="mt-1">{plan.explanation}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => onEdit(3)}>Add it to my answers</button>
            <button type="button" className="btn-outline" disabled={busy} onClick={() => start(() => void intakeOpenWorkspaceAction(sessionId))}>Answer in the workspace instead</button>
          </div>
        </div>
      ) : (
        <div className="mt-6 rounded-[20px] bg-green p-5 text-white sm:p-6">
          <div className="text-[13px] font-bold tracking-[0.08em] text-amber uppercase">Suggested plan</div>
          {plan.explanation && <p className="mt-2 text-[15px] leading-relaxed text-on-green-muted">{plan.explanation}</p>}
          {steps.length > 0 && (
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-[15px] leading-relaxed">
              {steps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          )}
          <details className="mt-3 text-[14px] text-on-green-muted">
            <summary className="cursor-pointer font-bold">See the exact commands</summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded-sm bg-green-deep p-3 font-mono text-[12.5px] whitespace-pre-wrap text-white">{plan.commands.join("\n")}</pre>
          </details>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="btn-amber" disabled={busy} onClick={approve}>{busy && what === "run" ? "Running your analysis… this can take a minute" : "Approve plan and start"}</button>
            <button type="button" className="inline-flex min-h-11 items-center rounded-full border-2 border-white px-5 text-[15px] font-bold text-white" disabled={busy} onClick={() => onEdit(3)}>Change my answers</button>
            <button type="button" className="inline-flex min-h-11 items-center px-3 text-[15px] font-bold text-white underline" disabled={busy} onClick={draft}>Draft again</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-4 rounded-sm bg-amber-tint px-4 py-3 text-[14.5px]">{error}</p>}
    </>
  );
}
