"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition, type ReactNode } from "react";
import {
  olsApproveAction,
  olsOptionsAction,
  olsPreviewAction,
  olsProfileAction,
  olsRemediesAction,
  olsRestartAction,
  olsRunAction,
  olsSaveAction,
  olsStartAction,
  olsTestsAction,
  olsTextsAction,
  type OlsResult,
} from "@/app/actions/ols";
import { Icon } from "@/components/Icons";
import { ApaTable, StataLog } from "@/components/stats/Output";
import {
  LEVELS,
  STAGES,
  STAGE_INFO,
  hypotheses,
  label as labelOf,
  methodsText,
  olsAllowed,
  questionProblems,
  stageIndex,
  type Check,
  type Level,
  type OlsState,
  type OlsVar,
  PREP_KINDS,
  type PrepItem,
  type PrepKind,
  type PrepUse,
  type ProfileItem,
  type ProfileValue,
  type Remedies,
  type Stage,
  type Table,
} from "@/lib/olsAnalyst";

type Out = { command: string; ok: boolean; error?: string; log?: string; images?: { title: string; png: string }[] };
type Var = { name: string; label: string };

export function OlsAnalyst(props: { session: { id: string; title: string; fileName: string; nObs: number; nVars: number }; variables: Var[]; state: OlsState | null; outputs: Record<string, Out[]>; canRun: boolean }) {
  const { session, variables, outputs, canRun } = props;
  const router = useRouter();
  const [state, setState] = useState<OlsState | null>(props.state);
  const [view, setView] = useState<Stage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const serverKey = JSON.stringify(props.state);
  useEffect(() => setState(props.state), [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = (fn: () => Promise<OlsResult>, after?: (r: OlsResult) => void) => {
    setError(null);
    start(async () => {
      const r = await fn();
      if (r.error) return setError(r.error);
      if (r.state) setState(r.state);
      after?.(r);
      router.refresh();
    });
  };
  const ctx: Ctx = { sessionId: session.id, state: state!, busy, act, outputs, variables, canRun };

  return (
    <div className="bg-parchment pb-16">
      <div className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <Link href={`/tools/stats/${session.id}`} className="grid h-9 w-9 place-items-center rounded-full text-ink-muted no-underline hover:bg-parchment" aria-label="Back to the workspace">
            <span className="text-xl leading-none">‹</span>
          </Link>
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-[17px] font-bold">
              OLS analyst · {session.title}
              {state && <span className="ml-2 rounded-full bg-parchment px-2 py-0.5 align-middle text-[12px] font-bold text-ink-muted">{state.mode === "course" ? "Course conventions" : "General research"}</span>}
            </div>
            <div className="text-[13px] text-ink-muted">
              {session.fileName} · {session.nObs.toLocaleString()} rows · {session.nVars} variables
            </div>
          </div>
          {state && (
            <button
              type="button"
              className="text-sm text-ink-muted underline"
              disabled={busy}
              onClick={() => {
                if (confirm("Start the OLS analyst over? Your runs stay in the workspace.")) act(() => olsRestartAction(session.id), () => setView(null));
              }}
            >
              Start over
            </button>
          )}
        </div>
      </div>

      {!state ? (
        <Welcome sessionId={session.id} busy={busy} canRun={canRun} onStart={(mode) => act(() => olsStartAction(session.id, mode))} />
      ) : (
        <div className="mx-auto mt-6 grid max-w-[1080px] gap-5 px-3 sm:px-6 lg:grid-cols-[230px_1fr]">
          <nav aria-label="Stages" className="lg:sticky lg:top-4 lg:self-start">
            <ol className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {STAGES.map((s) => {
                const done = !!state.approved[s];
                const current = state.stage === s;
                const reachable = stageIndex(s) <= stageIndex(state.stage);
                const shown = (view ?? state.stage) === s;
                return (
                  <li key={s} className="shrink-0">
                    <button
                      type="button"
                      disabled={!reachable}
                      onClick={() => setView(s === state.stage ? null : s)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm ${shown ? "bg-white shadow-sm ring-1 ring-line" : ""} ${reachable ? "" : "opacity-45"}`}
                      aria-current={current ? "step" : undefined}
                    >
                      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-[13px] font-bold ${done ? "border-green bg-green text-white" : current ? "border-amber bg-amber text-ink" : "border-line bg-white text-ink-muted"}`}>
                        {done ? <Icon name="check" size={14} /> : STAGE_INFO[s].letter}
                      </span>
                      <span className={current ? "font-bold" : ""}>{STAGE_INFO[s].title}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main className="min-w-0">
            <div className="rounded-[24px] border border-line bg-white p-5 sm:p-8">
              <StagePanel stage={view ?? state.stage} ctx={ctx} />
              {error && (
                <p role="alert" className="mt-5 rounded-sm bg-amber-tint px-4 py-3 text-[14.5px] text-ink">
                  {error}
                </p>
              )}
            </div>
            {state.log.length > 0 && <StageLog state={state} />}
          </main>
        </div>
      )}
    </div>
  );
}

type Ctx = {
  sessionId: string;
  state: OlsState;
  busy: boolean;
  act: (fn: () => Promise<OlsResult>, after?: (r: OlsResult) => void) => void;
  outputs: Record<string, Out[]>;
  variables: Var[];
  canRun: boolean;
};

function Welcome({ busy, canRun, onStart }: { sessionId: string; busy: boolean; canRun: boolean; onStart: (mode: "general" | "course") => void }) {
  const [mode, setMode] = useState<"general" | "course">("general");
  return (
    <div className="mx-auto mt-8 max-w-[760px] px-3 sm:px-6">
      <div className="rounded-[28px] border border-line bg-white p-6 sm:p-10">
        <p className="text-[13px] font-bold tracking-wide text-amber uppercase">OLS analyst</p>
        <h1 className="mt-1 font-display text-[28px] leading-tight font-bold">Linear regression, one checked step at a time</h1>
        <p className="mt-3 text-[15.5px] text-ink-muted">
          For when you know you want an OLS regression. The analyst follows one established workflow, from the research question to the final model and write-up. You decide at every stage; nothing moves on until you approve it.
        </p>
        <ol className="mt-6 grid gap-2 sm:grid-cols-2">
          {STAGES.map((s) => (
            <li key={s} className="flex gap-3 rounded-xl bg-parchment px-3 py-2.5 text-sm">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-[12px] font-bold">{STAGE_INFO[s].letter}</span>
              <span>
                <b>{STAGE_INFO[s].title}.</b> <span className="text-ink-muted">{STAGE_INFO[s].goal}</span>
              </span>
            </li>
          ))}
        </ol>
        <ul className="mt-6 space-y-1.5 text-[14.5px] text-ink-muted">
          <li>Every number comes from the statistics engine. The tables are built by code from that output, not written by AI.</li>
          <li>Every step runs as Stata commands, so the whole analysis exports as a do-file you can run in Stata.</li>
        </ul>
        <fieldset className="mt-7">
          <legend className="text-sm font-bold">Which conventions?</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {(
              [
                ["general", "General research", "Standard practice for theses, papers and reports. Includes the optional functional-form test."],
                ["course", "Course assignment", "Only the commands taught in a first graduate statistics course, with the instructor-style conventions."],
              ] as const
            ).map(([v, t, d]) => (
              <label key={v} className={`cursor-pointer rounded-xl border p-3 text-sm ${mode === v ? "border-ink bg-parchment" : "border-line"}`}>
                <input type="radio" name="mode" className="mr-2" checked={mode === v} onChange={() => setMode(v)} />
                <b>{t}</b>
                <span className="mt-1 block text-ink-muted">{d}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" className="btn-primary mt-7" disabled={busy || !canRun} onClick={() => onStart(mode)}>
          {busy ? "Starting…" : "Start →"}
        </button>
        {!canRun && <p className="mt-3 text-sm text-ink-muted">Your trial has ended. Upgrade to run analyses.</p>}
      </div>
    </div>
  );
}

function StagePanel({ stage, ctx }: { stage: Stage; ctx: Ctx }) {
  const readOnly = stage !== ctx.state.stage || !!ctx.state.approved[stage];
  const head = (
    <div className="mb-6">
      <p className="text-[13px] font-bold tracking-wide text-amber uppercase">
        Stage {STAGE_INFO[stage].letter}
        {ctx.state.approved[stage] ? " · approved" : ""}
      </p>
      <h2 className="mt-1 font-display text-[24px] leading-tight font-bold">{STAGE_INFO[stage].title}</h2>
      <p className="mt-1.5 text-[15px] text-ink-muted">{STAGE_INFO[stage].goal}</p>
    </div>
  );
  return (
    <>
      {head}
      {stage === "question" && <QuestionStage ctx={ctx} readOnly={readOnly} />}
      {stage === "inspect" && <InspectStage ctx={ctx} readOnly={readOnly} />}
      {stage === "prepare" && <PrepareStage ctx={ctx} readOnly={readOnly} />}
      {stage === "describe" && <RunStage ctx={ctx} stage="describe" readOnly={readOnly} />}
      {stage === "screen" && <RunStage ctx={ctx} stage="screen" readOnly={readOnly} />}
      {stage === "models" && <RunStage ctx={ctx} stage="models" readOnly={readOnly} />}
      {stage === "diagnose" && <RunStage ctx={ctx} stage="diagnose" readOnly={readOnly} />}
      {stage === "final" && <RunStage ctx={ctx} stage="final" readOnly={readOnly} />}
    </>
  );
}

// ───────── A ─────────

function QuestionStage({ ctx, readOnly }: { ctx: Ctx; readOnly: boolean }) {
  const { state, variables, act, busy, sessionId } = ctx;
  const [d, setD] = useState<OlsState>(state);
  const key = JSON.stringify(state);
  useEffect(() => setD(state), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<OlsState>) => setD((x) => ({ ...x, ...patch }));
  const setVar = (name: string, patch: Partial<OlsVar>) => set({ vars: d.vars.map((v) => (v.name === name ? { ...v, ...patch } : v)) });
  const prof = useMemo(() => new Map((d.profile ?? []).map((p) => [p.name, p])), [d.profile]);
  const fields = (x: OlsState): Partial<OlsState> => ({ question: x.question, unit: x.unit, dv: x.dv, dvLevel: x.dvLevel, vars: x.vars, labels: x.labels, interaction: x.interaction, sampleIf: x.sampleIf, weight: x.weight, alpha: x.alpha, vifCut: x.vifCut, mode: x.mode });
  const profiled = !!d.profile && [d.dv, ...d.vars.map((v) => v.name)].every((n) => prof.has(n));
  const dirty = JSON.stringify(fields(d)) !== JSON.stringify(fields(state));
  const problems = questionProblems(d);
  const [adding, setAdding] = useState("");
  const options = variables.filter((v) => v.name !== d.dv && !d.vars.some((x) => x.name === v.name));
  const vlabel = (v: Var) => (v.label ? `${v.name} — ${v.label.slice(0, 60)}` : v.name);

  if (readOnly) {
    return (
      <div className="space-y-3 text-[15px]">
        <p>
          <b>Question.</b> {state.question}
        </p>
        <p>
          <b>Outcome.</b> {labelOf(state, state.dv)} ({state.dvLevel})
        </p>
        <ul className="list-disc pl-5">
          {state.vars.map((v) => (
            <li key={v.name}>
              {labelOf(state, v.name)} — {v.level}
              {v.level === "ordinal" ? (v.asContinuous === false ? ", as categories" : ", as continuous") : ""}
              {v.role === "focal" ? ", focal" : ", control"}
              {v.base !== null && v.base !== undefined ? `, reference = ${v.base}` : ""}
            </li>
          ))}
        </ul>
        {hypotheses(state).map((h) => (
          <p key={h} className="text-ink-muted">
            {h}
          </p>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <Field label="Research question" hint="One sentence that names the outcome, the main predictor, and any group difference: “Does X affect Y, and does that effect differ by Z?”">
        <textarea className="field min-h-[80px]" value={d.question} onChange={(e) => set({ question: e.target.value })} maxLength={600} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Outcome (dependent variable)" hint="OLS needs an interval/ratio outcome.">
          <select className="field" value={d.dv} onChange={(e) => set({ dv: e.target.value, dvLevel: undefined, vars: d.vars.filter((v) => v.name !== e.target.value) })}>
            <option value="">Choose…</option>
            {variables.map((v) => (
              <option key={v.name} value={v.name}>
                {vlabel(v)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Unit of analysis" hint="Every variable must be measured on this unit.">
          <input className="field" value={d.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="individuals, households, states…" />
        </Field>
      </div>

      <Field label="Predictors (independent variables)" hint="Focal: the predictors your question is about. Controls: variables theory ties to both the outcome and the focal predictor.">
        <div className="space-y-2">
          {d.vars.map((v) => (
            <div key={v.name} className="flex flex-wrap items-center gap-2 rounded-xl bg-parchment px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-mono">{v.name}</span>
              <select className="field w-auto py-1" value={v.role} onChange={(e) => setVar(v.name, { role: e.target.value as OlsVar["role"] })}>
                <option value="focal">Focal</option>
                <option value="control">Control</option>
              </select>
              <button type="button" className="text-ink-muted underline" onClick={() => set({ vars: d.vars.filter((x) => x.name !== v.name), interaction: d.interaction && (d.interaction.x === v.name || d.interaction.z === v.name) ? null : d.interaction })}>
                Remove
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <select className="field" value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Add a predictor…</option>
              {options.map((v) => (
                <option key={v.name} value={v.name}>
                  {vlabel(v)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-outline shrink-0"
              disabled={!adding}
              onClick={() => {
                set({ vars: [...d.vars, { name: adding, level: undefined as unknown as Level, role: d.vars.length ? "control" : "focal" }] });
                setAdding("");
              }}
            >
              Add
            </button>
          </div>
        </div>
      </Field>

      <Field label="Does the question ask whether an effect differs between groups?" hint="An interaction (moderation): the effect of X on the outcome depends on Z. Leave it off if the question doesn't ask this.">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!d.interaction} onChange={(e) => set({ interaction: e.target.checked ? { x: d.vars[0]?.name ?? "", z: d.vars[1]?.name ?? "" } : null })} />
          Yes, test an interaction
        </label>
        {d.interaction && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span>Does the effect of</span>
            <select className="field w-auto" value={d.interaction.x} onChange={(e) => set({ interaction: { ...d.interaction!, x: e.target.value } })}>
              {d.vars.map((v) => (
                <option key={v.name}>{v.name}</option>
              ))}
            </select>
            <span>differ by</span>
            <select className="field w-auto" value={d.interaction.z} onChange={(e) => set({ interaction: { ...d.interaction!, z: e.target.value } })}>
              {d.vars.map((v) => (
                <option key={v.name}>{v.name}</option>
              ))}
            </select>
            <span>?</span>
          </div>
        )}
      </Field>

      <details className="rounded-xl border border-line p-4">
        <summary className="cursor-pointer text-sm font-bold">Sample, weights and thresholds</summary>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Analytic sample (optional)" hint="A Stata condition that keeps only the groups you compare, e.g. hispanic<=1.">
            <input className="field font-mono" value={d.sampleIf} onChange={(e) => set({ sampleIf: e.target.value })} placeholder="leave empty for everyone" />
          </Field>
          <Field label="Survey weight (optional)" hint="Used as [pw=…] in the regressions. Diagnostics run unweighted.">
            <select className="field" value={d.weight?.var ?? ""} onChange={(e) => set({ weight: e.target.value ? { var: e.target.value, kind: "pw" } : null })}>
              <option value="">No weight</option>
              {variables.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Significance level (α)">
            <select className="field" value={d.alpha} onChange={(e) => set({ alpha: Number(e.target.value) })}>
              <option value={0.05}>.05 (95% confidence)</option>
              <option value={0.01}>.01 (99% confidence)</option>
            </select>
          </Field>
          <Field label="VIF cut-off">
            <select className="field" value={d.vifCut} onChange={(e) => set({ vifCut: Number(e.target.value) })}>
              <option value={10}>10 (common rule)</option>
              <option value={5}>5 (stricter)</option>
            </select>
          </Field>
        </div>
      </details>

      <div className="flex flex-wrap gap-2 border-t border-line pt-5">
        <button type="button" className="btn-outline" disabled={busy || !d.dv || !d.vars.length} onClick={() => act(() => olsSaveAction(sessionId, fields(d)), () => act(() => olsProfileAction(sessionId)))}>
          {busy ? "Checking…" : profiled && !dirty ? "Check the variables again" : "Save and check the variables →"}
        </button>
      </div>

      {profiled && (
        <div className="space-y-4">
          <h3 className="font-display text-[19px] font-bold">Levels of measurement</h3>
          <p className="text-[14.5px] text-ink-muted">The level decides every later choice of statistic, test and how the variable enters the model. The suggestion comes from the values; confirm or change it.</p>
          <VarCard p={prof.get(d.dv)!} isDv state={d} onLabel={(t) => set({ labels: { ...d.labels, [d.dv]: t } })} onLevel={(l) => set({ dvLevel: l })} />
          {d.vars.map((v) => (
            <VarCard key={v.name} p={prof.get(v.name)!} v={v} state={d} onLabel={(t) => set({ labels: { ...d.labels, [v.name]: t } })} onVar={(patch) => setVar(v.name, patch)} />
          ))}
          <div className="rounded-xl bg-parchment p-4 text-[14.5px]">
            <b>Hypotheses</b>
            {hypotheses(d).map((h) => (
              <p key={h} className="mt-1">
                {h}
              </p>
            ))}
            <p className="mt-1 text-ink-muted">We reject or fail to reject H0; we never “accept” it. α = {String(d.alpha).replace(/^0/, "")}.</p>
          </div>
        </div>
      )}

      {problems.length > 0 && (profiled || d.question) && (
        <ul className="list-disc space-y-1 pl-5 text-[14px] text-ink-muted">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="flex justify-end border-t border-line pt-5">
        <button type="button" className="btn-primary" disabled={busy || problems.length > 0 || !profiled} onClick={() => act(() => olsSaveAction(sessionId, fields(d)), () => act(() => olsApproveAction(sessionId, "question")))}>
          Approve and continue →
        </button>
      </div>
    </div>
  );
}

function VarCard({ p, v, isDv, state, onLabel, onLevel, onVar }: { p: ProfileItem; v?: OlsVar; isDv?: boolean; state: OlsState; onLabel: (t: string) => void; onLevel?: (l: Level) => void; onVar?: (patch: Partial<OlsVar>) => void }) {
  const level = (isDv ? state.dvLevel : v?.level) ?? (p.suggested === "constant" ? undefined : p.suggested);
  const allowed = isDv && level ? olsAllowed(level, p.distinct) : null;
  const validValues = p.values.filter((x) => !x.missingCode);
  const needsBase = v && (v.level === "binary" || v.level === "nominal" || (v.level === "ordinal" && v.asContinuous === false));
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-[15px] font-bold">{p.name}</span>
        <span className="text-[13px] text-ink-muted">{isDv ? "Outcome" : v?.role === "focal" ? "Focal predictor" : "Control"}</span>
        {p.label && <span className="text-[13px] text-ink-muted">· {p.label}</span>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Name in tables and text">
          <input className="field" value={state.labels[p.name] ?? ""} onChange={(e) => onLabel(e.target.value)} maxLength={80} />
        </Field>
        <Field label="Level of measurement" hint={`Suggested: ${p.suggested}. ${p.reason}`}>
          <select className="field" value={level ?? ""} onChange={(e) => (isDv ? onLevel?.(e.target.value as Level) : onVar?.({ level: e.target.value as Level, base: null }))}>
            <option value="">Choose…</option>
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label} — {l.hint}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {validValues.length > 0 && (
        <p className="mt-2 text-[13px] text-ink-muted">
          Values:{" "}
          {validValues
            .slice(0, 10)
            .map((x) => `${x.value}${x.label ? ` = ${x.label}` : ""} (${x.n.toLocaleString()})`)
            .join(" · ")}
          {validValues.length > 10 ? " · …" : ""}
        </p>
      )}
      {p.missingCodes.length > 0 && (
        <p className="mt-1 text-[13px] text-ink">
          Possible missing-data codes: {p.missingCodes.map((m) => `${m.value}${m.label ? ` (${m.label})` : ""}, n = ${m.n.toLocaleString()}`).join("; ")}. You'll set these to missing in stage C.
        </p>
      )}
      {allowed && <p className={`mt-2 text-[14px] ${allowed.ok ? "text-green" : "font-bold text-ink"}`}>{allowed.why}</p>}
      {v && v.level === "ordinal" && (
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.asContinuous !== false} onChange={(e) => onVar?.({ asContinuous: e.target.checked, base: null })} />
          Treat as continuous (usual for many ordered levels, like a 7-point party ID or 5 education levels)
        </label>
      )}
      {v && needsBase && (
        <Field label="Reference group" hint="Every other group is compared with this one. Pick the comparison your question asks for.">
          <select className="field" value={v.base ?? ""} onChange={(e) => onVar?.({ base: e.target.value === "" ? null : Number(e.target.value) })}>
            <option value="">Choose…</option>
            {validValues.map((x) => (
              <option key={x.value} value={x.value}>
                {x.value}
                {x.label ? ` = ${x.label}` : ""}
              </option>
            ))}
          </select>
        </Field>
      )}
      {v && v.role === "focal" && (
        <Field label="Expected direction (Ha)" hint="Two-tailed unless theory gives a direction.">
          <select className="field" value={v.direction ?? "two"} onChange={(e) => onVar?.({ direction: e.target.value as OlsVar["direction"] })}>
            <option value="two">Related (two-tailed)</option>
            <option value="positive">Positive</option>
            <option value="negative">Negative</option>
          </select>
        </Field>
      )}
    </div>
  );
}

// ───────── B ─────────

function InspectStage({ ctx, readOnly }: { ctx: Ctx; readOnly: boolean }) {
  const { state, act, busy, sessionId, outputs } = ctx;
  const res = state.results.inspect;
  const flagged = (state.profile ?? []).filter((p) => p.missingCodes.length);
  return (
    <div className="space-y-5">
      <p className="text-[15px]">Read each variable's raw coding before changing anything: its values, value labels, range and the codes used for missing data (refused, don't know, not asked).</p>
      <Commands list={["describe, short", `codebook ${[state.dv, ...state.vars.map((v) => v.name)].join(" ")}`]} />
      {!readOnly && (
        <button type="button" className="btn-outline" disabled={busy} onClick={() => act(() => olsRunAction(sessionId, "inspect"))}>
          {busy ? "Running…" : res ? "Run again" : "Run"}
        </button>
      )}
      {res && <Logs out={outputs[res.runId]} open />}
      {res && (
        <div className="rounded-xl bg-parchment p-4 text-[14.5px]">
          <b>Missing-data codes found</b>
          {flagged.length ? (
            <ul className="mt-1 list-disc pl-5">
              {flagged.map((p) => (
                <li key={p.name}>
                  {p.name}: {p.missingCodes.map((m) => `${m.value}${m.label ? ` (${m.label})` : ""}`).join(", ")}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1">None found in the labels or as negative values. Check the codebook above for others (such as 99 or 999).</p>
          )}
        </div>
      )}
      {!readOnly && res && <Approve ctx={ctx} stage="inspect" />}
    </div>
  );
}

// ───────── C ─────────

function PrepareStage({ ctx, readOnly }: { ctx: Ctx; readOnly: boolean }) {
  const { state, act, busy, sessionId, outputs } = ctx;
  const res = state.results.prepare;
  const modelVars = [state.dv, ...state.vars.map((v) => v.name)];
  const prof = new Map((state.profile ?? []).map((p) => [p.name, p]));
  const [items, setItems] = useState<PrepItem[]>(() =>
    modelVars.flatMap((n) => {
      const p = prof.get(n);
      return p && p.missingCodes.length ? [{ kind: "missing" as const, name: n, label: labelOf(state, n), missing: p.missingCodes.map((m) => m.value), newName: `${n.slice(0, 29)}_r` }] : [];
    }),
  );
  const [cmds, setCmds] = useState<string[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [adding, setAdding] = useState<{ kind: PrepKind; name: string }>({ kind: "dummy", name: modelVars[0] });
  useEffect(() => setCmds(null), [JSON.stringify(items)]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = (i: number, patch: Partial<PrepItem>) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const remove = (i: number) => setItems((xs) => xs.filter((_, j) => j !== i));
  const add = () => {
    const k = PREP_KINDS.find((x) => x.kind === adding.kind)!;
    const n = adding.name;
    const base = n.slice(0, 26);
    const fresh: Record<PrepKind, PrepItem> = {
      missing: { kind: "missing", name: n, missing: [], newName: `${base}_r` },
      range: { kind: "range", name: n, min: null, max: null, newName: `${base}_c` },
      dummy: { kind: "dummy", name: n, dummy: { newName: `${base}_d`, group1: [], group0: [], label1: "", label0: "" } },
      recode: { kind: "recode", name: n, groups: [], rest: "missing", newName: `${base}_g`, use: { as: "replace" } },
      reverse: { kind: "reverse", name: n, newName: `${base}_rev` },
      index: { kind: "index", name: "", items: [], newName: "index1", use: { as: "focal", level: "interval" } },
      log: { kind: "log", name: n, newName: `ln_${base}` },
      rescale: { kind: "rescale", name: n, op: "/", factor: 1000, newName: `${base}_s` },
      compute: { kind: "compute", name: "", expression: "", newName: "newvar", use: { as: "control", level: "interval" } },
      construct: { kind: "construct", name: "", rules: [{ value: 1, condition: "", label: "" }, { value: 2, condition: "", label: "" }], newName: "newcat", use: { as: "focal", level: "ordinal", base: 1 } },
    };
    setItems((xs) => [...xs, k.source ? fresh[adding.kind] : { ...fresh[adding.kind] }]);
  };

  if (readOnly) {
    return res ? (
      <div className="space-y-4">
        <Commands list={(res.payload.commands as string[]) ?? []} />
        <Logs out={outputs[res.runId]} />
      </div>
    ) : (
      <p className="text-[15px]">Nothing needed preparing.</p>
    );
  }
  const kindInfo = PREP_KINDS.find((k) => k.kind === adding.kind)!;
  return (
    <div className="space-y-5">
      <p className="text-[15px]">
        The course rule: never overwrite an original variable. Each change makes a new variable, labelled and checked against the original. Missing-data codes found in stage A are listed already; add any other change the analysis needs.
      </p>
      {items.map((it, i) => (
        <PrepCard key={i} it={it} ctx={ctx} prof={prof} onChange={(p) => update(i, p)} onRemove={() => remove(i)} />
      ))}
      <div className="rounded-xl border border-dashed border-line p-4">
        <b className="text-sm">Add a change</b>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <select className="field w-auto py-2" value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value as PrepKind })}>
            {PREP_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.title}
              </option>
            ))}
          </select>
          {kindInfo.source && (
            <select className="field w-auto py-2" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })}>
              {(adding.kind === "dummy" || adding.kind === "recode" ? modelVars : [...modelVars, ...ctx.variables.map((v) => v.name).filter((n) => !modelVars.includes(n))]).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="btn-outline" onClick={add}>
            Add
          </button>
        </div>
        <p className="mt-1.5 text-[13px] text-ink-muted">{kindInfo.when}.</p>
      </div>
      {items.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-outline"
              disabled={busy}
              onClick={() =>
                act(
                  () => olsPreviewAction(sessionId, "prepare", items),
                  (r) => {
                    setCmds(r.commands ?? []);
                    setWarnings(r.warnings ?? []);
                  },
                )
              }
            >
              Show the commands
            </button>
            {cmds && (
              <button type="button" className="btn-primary" disabled={busy || !ctx.canRun} onClick={() => act(() => olsRunAction(sessionId, "prepare", items))}>
                {busy ? "Running…" : "Run these commands"}
              </button>
            )}
          </div>
          {cmds && <Commands list={cmds} />}
          {warnings.map((w) => (
            <p key={w} className="rounded-sm bg-amber-tint px-3 py-2 text-[14px]">
              {w}
            </p>
          ))}
        </>
      ) : (
        <p className="text-[14.5px] text-ink-muted">Nothing to change: the variables will be used as they are.</p>
      )}
      {res && <Logs out={outputs[res.runId]} open />}
      {(res || items.length === 0) && <Approve ctx={ctx} stage="prepare" />}
    </div>
  );
}

function PrepCard({ it, ctx, prof, onChange, onRemove }: { it: PrepItem; ctx: Ctx; prof: Map<string, ProfileItem>; onChange: (p: Partial<PrepItem>) => void; onRemove: () => void }) {
  const kind = it.kind ?? (it.dummy ? "dummy" : "missing");
  const info = PREP_KINDS.find((k) => k.kind === kind)!;
  const p = it.name ? prof.get(it.name) : undefined;
  const values = (p?.values ?? []).filter((x) => !x.missingCode);
  const nums = (t: string) => t.split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
  const allVars = ctx.variables.map((v) => v.name);
  return (
    <div className="rounded-xl border border-line p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b>
          {info.title}
          {it.name ? <span className="font-mono font-normal"> · {it.name}</span> : null}
        </b>
        <button type="button" className="text-ink-muted underline" onClick={onRemove}>
          Remove
        </button>
      </div>
      <div className="mt-3 space-y-3">
        {kind === "missing" && (
          <>
            {(p?.missingCodes.length ?? 0) > 0 && (
              <div>
                {p!.missingCodes.map((m) => (
                  <label key={m.value} className="mr-4 inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={!!it.missing?.includes(m.value)} onChange={(e) => onChange({ missing: e.target.checked ? [...(it.missing ?? []), m.value] : (it.missing ?? []).filter((x) => x !== m.value) })} />
                    {m.value}
                    {m.label ? ` (${m.label})` : ""}, n = {m.n.toLocaleString()}
                  </label>
                ))}
              </div>
            )}
            <Small label="Codes to set to missing (comma-separated)">
              <input className="field py-2 font-mono" defaultValue={(it.missing ?? []).join(", ")} onBlur={(e) => onChange({ missing: nums(e.target.value) })} placeholder="e.g. -9, -8, 99" />
            </Small>
          </>
        )}
        {kind === "range" && (
          <div className="grid gap-2 sm:grid-cols-2">
            <Small label={`Lowest possible value${p?.min !== undefined ? ` (data: ${p?.min})` : ""}`}>
              <input className="field py-2" type="number" value={it.min ?? ""} onChange={(e) => onChange({ min: e.target.value === "" ? null : Number(e.target.value) })} />
            </Small>
            <Small label={`Highest possible value${p?.max !== undefined ? ` (data: ${p?.max})` : ""}`}>
              <input className="field py-2" type="number" value={it.max ?? ""} onChange={(e) => onChange({ max: e.target.value === "" ? null : Number(e.target.value) })} />
            </Small>
          </div>
        )}
        {kind === "dummy" && p && it.dummy && <DummyBuilder p={p} d={it.dummy} onChange={(dummy) => onChange({ dummy })} />}
        {kind === "recode" && <RecodeEditor it={it} values={values} onChange={onChange} />}
        {kind === "rescale" && (
          <div className="flex flex-wrap items-center gap-2">
            <span>New variable = {it.name}</span>
            <select className="field w-auto py-2" value={it.op} onChange={(e) => onChange({ op: e.target.value as "/" | "*" })}>
              <option value="/">÷</option>
              <option value="*">×</option>
            </select>
            <input className="field w-32 py-2" type="number" value={it.factor ?? ""} onChange={(e) => onChange({ factor: Number(e.target.value) })} />
          </div>
        )}
        {kind === "log" && <p className="text-ink-muted">Natural log. If the variable has zeros or negative values, it is shifted so the smallest value becomes 1 before taking the log (the commands show it).</p>}
        {kind === "reverse" && <p className="text-ink-muted">The scale is flipped (lowest becomes highest), keeping each category's label.</p>}
        {kind === "index" && (
          <div className="space-y-2">
            <p className="text-ink-muted">Pick the items. Recode them to the same direction and range first (reverse an item here if it runs the other way). Adding with + is casewise: a case missing any item is missing on the index. Cronbach's alpha is shown.</p>
            {(it.items ?? []).map((x, j) => (
              <div key={j} className="flex flex-wrap items-center gap-3">
                <span className="font-mono">{x.name}</span>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={!!x.reverse} onChange={(e) => onChange({ items: (it.items ?? []).map((y, k) => (k === j ? { ...y, reverse: e.target.checked } : y)) })} />
                  reverse it
                </label>
                <button type="button" className="text-ink-muted underline" onClick={() => onChange({ items: (it.items ?? []).filter((_, k) => k !== j) })}>
                  remove
                </button>
              </div>
            ))}
            <select className="field w-auto py-2" value="" onChange={(e) => e.target.value && onChange({ items: [...(it.items ?? []), { name: e.target.value }] })}>
              <option value="">Add an item…</option>
              {allVars.filter((n) => !(it.items ?? []).some((x) => x.name === n)).map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </div>
        )}
        {kind === "compute" && (
          <Small label="Expression (variable names, numbers, + − × ÷, brackets)">
            <input className="field py-2 font-mono" value={it.expression ?? ""} onChange={(e) => onChange({ expression: e.target.value })} placeholder="lifeex_f - lifeex_m" />
          </Small>
        )}
        {kind === "construct" && (
          <div className="space-y-2">
            <p className="text-ink-muted">One row per category: its code, the Stata condition that defines it, and its label. Cases matching no condition stay missing.</p>
            {(it.rules ?? []).map((r, j) => (
              <div key={j} className="grid gap-2 sm:grid-cols-[70px_1fr_180px_auto]">
                <input className="field py-2" type="number" value={r.value} onChange={(e) => onChange({ rules: (it.rules ?? []).map((x, k) => (k === j ? { ...x, value: Number(e.target.value) } : x)) })} />
                <input className="field py-2 font-mono" value={r.condition} placeholder="born_in_usa==4" onChange={(e) => onChange({ rules: (it.rules ?? []).map((x, k) => (k === j ? { ...x, condition: e.target.value } : x)) })} />
                <input className="field py-2" value={r.label} placeholder="Label" onChange={(e) => onChange({ rules: (it.rules ?? []).map((x, k) => (k === j ? { ...x, label: e.target.value } : x)) })} />
                <button type="button" className="text-ink-muted underline" onClick={() => onChange({ rules: (it.rules ?? []).filter((_, k) => k !== j) })}>
                  remove
                </button>
              </div>
            ))}
            <button type="button" className="text-sm underline" onClick={() => onChange({ rules: [...(it.rules ?? []), { value: (it.rules?.length ?? 0) + 1, condition: "", label: "" }] })}>
              Add a category
            </button>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {kind === "dummy" ? null : (
            <Small label="New variable name">
              <input className="field py-2 font-mono" value={it.newName ?? ""} onChange={(e) => onChange({ newName: e.target.value })} />
            </Small>
          )}
          <Small label="Name in tables and text">
            <input className="field py-2" value={it.label ?? ""} onChange={(e) => onChange({ label: e.target.value })} placeholder={it.name ? labelOf(ctx.state, it.name) : ""} />
          </Small>
        </div>
        {(kind === "index" || kind === "compute" || kind === "construct" || kind === "recode") && <UseEditor it={it} ctx={ctx} onChange={onChange} />}
      </div>
    </div>
  );
}

function RecodeEditor({ it, values, onChange }: { it: PrepItem; values: ProfileValue[]; onChange: (p: Partial<PrepItem>) => void }) {
  // value -> new code, from the groups
  const codeOf = (v: number) => it.groups?.find((g) => g.values.includes(v))?.to;
  const setCode = (v: number, to: number | null) => {
    const groups = (it.groups ?? []).map((g) => ({ ...g, values: g.values.filter((x) => x !== v) }));
    if (to !== null) {
      const g = groups.find((x) => x.to === to);
      if (g) g.values.push(v);
      else groups.push({ values: [v], to, label: "" });
    }
    onChange({ groups: groups.filter((g) => g.values.length).sort((a, b) => a.to - b.to) });
  };
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[1fr_110px] gap-x-3 gap-y-1.5">
        <span className="text-ink-muted">Old value</span>
        <span className="text-ink-muted">New code</span>
        {values.map((x) => (
          <div key={x.value} className="contents">
            <span>
              {x.value}
              {x.label ? ` = ${x.label}` : ""} <span className="text-ink-muted">({x.n.toLocaleString()})</span>
            </span>
            <input className="field py-1.5" type="number" value={codeOf(x.value) ?? ""} onChange={(e) => setCode(x.value, e.target.value === "" ? null : Number(e.target.value))} />
          </div>
        ))}
      </div>
      {(it.groups ?? []).length > 0 && (
        <div className="space-y-1.5">
          <span className="text-ink-muted">Labels for the new codes</span>
          {(it.groups ?? []).map((g) => (
            <div key={g.to} className="flex items-center gap-2">
              <span className="w-10 text-right font-mono">{g.to}</span>
              <input className="field py-1.5" value={g.label} onChange={(e) => onChange({ groups: (it.groups ?? []).map((x) => (x.to === g.to ? { ...x, label: e.target.value } : x)) })} />
            </div>
          ))}
        </div>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={it.rest !== "keep"} onChange={(e) => onChange({ rest: e.target.checked ? "missing" : "keep" })} />
        Values without a new code become missing (else=.)
      </label>
    </div>
  );
}

function UseEditor({ it, ctx, onChange }: { it: PrepItem; ctx: Ctx; onChange: (p: Partial<PrepItem>) => void }) {
  const use = it.use ?? { as: "none" };
  const set = (p: Partial<PrepUse>) => onChange({ use: { ...use, ...p } });
  const codes = it.kind === "construct" ? (it.rules ?? []).map((r) => r.value) : it.kind === "recode" ? (it.groups ?? []).map((g) => g.to) : [];
  const categorical = use.level === "nominal" || use.level === "binary" || (use.level === "ordinal" && it.kind === "construct");
  return (
    <div className="grid gap-2 rounded-lg bg-parchment p-3 sm:grid-cols-3">
      <Small label="Use it in the model as">
        <select className="field py-2" value={use.as} onChange={(e) => set({ as: e.target.value as PrepUse["as"] })}>
          {it.kind === "recode" ? <option value="replace">In place of {it.name}</option> : <option value="replace">In place of a model variable</option>}
          <option value="outcome">The outcome</option>
          <option value="focal">A new focal predictor</option>
          <option value="control">A new control</option>
          <option value="none">Not in the model</option>
        </select>
      </Small>
      {use.as === "replace" && it.kind !== "recode" && (
        <Small label="Replacing">
          <select className="field py-2" value={use.replaces ?? ""} onChange={(e) => set({ replaces: e.target.value })}>
            <option value="">Choose…</option>
            {ctx.state.vars.map((v) => (
              <option key={v.name}>{v.name}</option>
            ))}
          </select>
        </Small>
      )}
      {use.as !== "none" && use.as !== "outcome" && (
        <Small label="Level of measurement">
          <select className="field py-2" value={use.level ?? ""} onChange={(e) => set({ level: e.target.value as Level })}>
            <option value="">Choose…</option>
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Small>
      )}
      {use.as !== "none" && use.as !== "outcome" && (categorical || use.level === "nominal") && codes.length > 0 && (
        <Small label="Reference group">
          <select className="field py-2" value={use.base ?? ""} onChange={(e) => set({ base: e.target.value === "" ? null : Number(e.target.value) })}>
            <option value="">Choose…</option>
            {codes.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Small>
      )}
    </div>
  );
}

function DummyBuilder({ p, d, onChange }: { p: ProfileItem; d: NonNullable<PrepItem["dummy"]>; onChange: (d: NonNullable<PrepItem["dummy"]>) => void }) {
  const vals = p.values.filter((x) => !x.missingCode);
  const toggle = (k: "group1" | "group0", v: number, on: boolean) => {
    const other = k === "group1" ? "group0" : "group1";
    onChange({ ...d, [k]: on ? [...d[k], v] : d[k].filter((x) => x !== v), [other]: d[other].filter((x) => x !== v) });
  };
  return (
    <div className="mt-2 space-y-2 rounded-lg bg-parchment p-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <span className="text-ink-muted">Value</span>
        <span className="text-center text-ink-muted">1 (group)</span>
        <span className="text-center text-ink-muted">0 (reference)</span>
        {vals.map((x) => (
          <div key={x.value} className="contents">
            <span>
              {x.value}
              {x.label ? ` = ${x.label}` : ""} <span className="text-ink-muted">({x.n.toLocaleString()})</span>
            </span>
            <input type="checkbox" className="justify-self-center" checked={d.group1.includes(x.value)} onChange={(e) => toggle("group1", x.value, e.target.checked)} />
            <input type="checkbox" className="justify-self-center" checked={d.group0.includes(x.value)} onChange={(e) => toggle("group0", x.value, e.target.checked)} />
          </div>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <input className="field font-mono" value={d.newName} onChange={(e) => onChange({ ...d, newName: e.target.value })} placeholder="new name" />
        <input className="field" value={d.label1} onChange={(e) => onChange({ ...d, label1: e.target.value })} placeholder="Name of group 1 (e.g. Hispanic)" />
        <input className="field" value={d.label0} onChange={(e) => onChange({ ...d, label0: e.target.value })} placeholder="Name of group 0 (e.g. White)" />
      </div>
    </div>
  );
}

function Small({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[13px] font-bold">{label}</span>
      <span className="mt-1 block">{children}</span>
    </label>
  );
}

// ───────── D–H ─────────

const RUN_INTRO: Partial<Record<Stage, string>> = {
  describe: "The analytic sample is every case with a valid value on every model variable (as the regression will use). It is marked once as analytic, and every description uses it.",
  screen: "Each predictor is tested against the outcome on its own. The test follows from the levels of measurement; a bivariate result is not the final answer, since an effect can change once other variables are controlled.",
  models: "First the correlation matrix (Table 2), then the focal predictor alone, then the main-effects model with controls" + "; the interaction model comes last when the question asks for it.",
  diagnose: "The four core checks run on the main-effects model (no interaction: an interaction inflates VIFs by construction). Each check has a picture and a formal test.",
  final: "The final model with the remedies you chose. Only significant results are interpreted; the others stay in the table without comment.",
};

function RunStage({ ctx, stage, readOnly }: { ctx: Ctx; stage: Stage; readOnly: boolean }) {
  const { state, act, busy, sessionId, outputs } = ctx;
  const res = state.results[stage];
  const [preview, setPreview] = useState<{ commands: string[]; tests?: { var: string; test: string; why: string }[] } | null>(null);
  const deps = JSON.stringify([state.vars, state.remedies, state.stage, state.options]);
  useEffect(() => {
    if (readOnly || res) return;
    let live = true;
    olsPreviewAction(sessionId, stage).then((r) => live && !r.error && setPreview({ commands: r.commands ?? [], tests: r.tests as { var: string; test: string; why: string }[] | undefined }));
    return () => {
      live = false;
    };
  }, [deps, stage, readOnly, !!res]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = res?.payload ?? {};
  return (
    <div className="space-y-5">
      <p className="text-[15px]">{RUN_INTRO[stage]}</p>
      {!res && preview && stage === "screen" && preview.tests && <TestChoice ctx={ctx} tests={preview.tests} />}
      {!res && !readOnly && stage === "models" && <ModelOptions ctx={ctx} />}
      {!res && preview && <Commands list={preview.commands} />}
      {!readOnly && !res && (
        <button type="button" className="btn-primary" disabled={busy || !preview || !ctx.canRun} onClick={() => act(() => olsRunAction(sessionId, stage))}>
          {busy ? "Running…" : "Run these commands"}
        </button>
      )}
      {res && (
        <>
          {stage === "describe" && <Tables tables={[p.table1 as Table]} downloads={[["table1", "Table 1 as PNG"]]} sessionId={sessionId} />}
          {stage === "screen" && <ScreenResults p={p} />}
          {stage === "describe" && (p.shape as { rightSkewed?: boolean; skewness?: number } | undefined)?.rightSkewed && (
            <p className="rounded-sm bg-amber-tint px-3 py-2 text-[14px]">
              The outcome is right-skewed (skewness = {(p.shape as { skewness: number }).skewness.toFixed(2)}). Keep it in mind for the diagnostics: a log of the outcome is one of the remedies there.
            </p>
          )}
          {stage === "models" && (
            <>
              <Tables tables={[p.table2 as Table, p.comparison as Table, ...(p.betaTable ? [p.betaTable as Table] : [])]} downloads={[["table2", "Table 2 as PNG"]]} sessionId={sessionId} />
              <ul className="list-disc space-y-1.5 pl-5 text-[14.5px]">
                {((p.sentences as string[]) ?? []).map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          {stage === "diagnose" && <DiagnoseResults ctx={ctx} p={p} readOnly={readOnly} images={(outputs[res.runId] ?? []).flatMap((o) => o.images ?? [])} />}
          {stage === "final" && <FinalResults ctx={ctx} p={p} />}
          {stage !== "diagnose" && <Images out={outputs[res.runId]} />}
          <Logs out={outputs[res.runId]} />
          {!readOnly && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
              <button type="button" className="btn-outline" disabled={busy} onClick={() => act(() => olsRunAction(sessionId, stage))}>
                Run again
              </button>
              <Approve ctx={ctx} stage={stage} inline />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ModelOptions({ ctx }: { ctx: Ctx }) {
  const o = ctx.state.options ?? {};
  const set = (patch: { beta?: boolean; nestedF?: boolean }) => ctx.act(() => olsOptionsAction(ctx.sessionId, { ...o, ...patch }));
  return (
    <div className="rounded-xl bg-parchment p-4 text-sm">
      <b>Only if your question or reader asks for them</b>
      <label className="mt-2 flex items-center gap-2">
        <input type="checkbox" disabled={ctx.busy} checked={!!o.beta} onChange={(e) => set({ beta: e.target.checked })} />
        Standardized coefficients (beta), to compare the relative strength of predictors in different units{ctx.state.weight ? " (not available with weights)" : ""}
      </label>
      <label className="mt-1 flex items-center gap-2">
        <input type="checkbox" disabled={ctx.busy} checked={!!o.nestedF} onChange={(e) => set({ nestedF: e.target.checked })} />
        A formal F test of the controls as a block (the change in R² is always described)
      </label>
    </div>
  );
}

function TestChoice({ ctx, tests }: { ctx: Ctx; tests: { var: string; test: string; why: string }[] }) {
  const names: Record<string, string> = { ttest: "Two-sample t-test", anova: "One-way ANOVA", pwcorr: "Pearson's r" };
  return (
    <div className="space-y-2">
      {tests.map((t) => (
        <div key={t.var} className="flex flex-wrap items-center gap-3 rounded-xl bg-parchment px-3 py-2 text-sm">
          <span className="w-36 shrink-0 truncate font-bold">{labelOf(ctx.state, t.var)}</span>
          <select className="field w-auto py-1" value={t.test} disabled={ctx.busy} onChange={(e) => ctx.act(() => olsTestsAction(ctx.sessionId, { [t.var]: e.target.value as "ttest" | "anova" | "pwcorr" }))}>
            {Object.entries(names).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <span className="min-w-0 flex-1 text-ink-muted">{t.why}</span>
        </div>
      ))}
    </div>
  );
}

function ScreenResults({ p }: { p: Record<string, unknown> }) {
  return (
    <div className="space-y-4">
      <Tables tables={[p.table as Table]} />
      <ul className="list-disc space-y-1.5 pl-5 text-[14.5px]">
        {((p.sentences as string[]) ?? []).map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

function DiagnoseResults({ ctx, p, readOnly, images }: { ctx: Ctx; p: Record<string, unknown>; readOnly: boolean; images: { title: string; png: string }[] }) {
  const checks = (p.checks as Check[]) ?? [];
  const [rem, setRem] = useState<Remedies>(ctx.state.remedies);
  useEffect(() => setRem(ctx.state.remedies), [JSON.stringify(ctx.state.remedies)]); // eslint-disable-line react-hooks/exhaustive-deps
  const pics: Record<string, string[]> = { influence: ["Added-variable"], heteroskedasticity: ["Residuals versus fitted"], normality: ["Histogram", "normal probability"], specification: [] };
  const opts = { logDv: false, alpha01: false, squares: [] as string[], jointTest: [] as string[], ...((p.options as object) ?? {}) };
  const het = checks.find((c) => c.key === "heteroskedasticity");
  const inf = checks.find((c) => c.key === "influence");
  return (
    <div className="space-y-4">
      <p className="text-[14px] text-ink-muted">Model checked: <span className="font-mono">{String(p.model)}</span></p>
      {checks.map((c) => (
        <div key={c.key} className={`rounded-xl border p-4 ${c.problem ? "border-amber" : "border-line"}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <b className="text-[16px]">
              {c.title}
              {c.optional ? " (optional)" : ""}
            </b>
            <span className={`rounded-full px-2.5 py-0.5 text-[12.5px] font-bold ${c.problem ? "bg-amber-tint text-ink" : "bg-green/10 text-green"}`}>{c.problem ? "Needs attention" : "OK"}</span>
          </div>
          <p className="mt-1 text-[13px] text-ink-muted">{c.method}</p>
          <p className="mt-2 text-[14.5px]">{c.finding}</p>
          {c.remedies.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-[14px]">
              {c.remedies.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {images
              .filter((im) => (pics[c.key] ?? []).some((k) => im.title.toLowerCase().includes(k.toLowerCase())))
              .map((im) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={im.title} src={`data:image/png;base64,${im.png}`} alt={im.title} className="w-full rounded-lg border border-line" />
              ))}
          </div>
        </div>
      ))}
      <div className="rounded-xl bg-parchment p-4 text-sm">
        <b className="text-[15px]">Remedies for the final model</b>
        <p className="mt-1 text-[13.5px] text-ink-muted">Ticked where a check found a problem. Your choice; it is logged and goes into the methods.</p>
        <Remedy on={rem.robust} disabled={readOnly} set={(v) => setRem({ ...rem, robust: v })} text={`Robust standard errors${het?.problem ? " (recommended: heteroskedasticity found)" : ""}`} />
        <Remedy on={rem.dropInfluential} disabled={readOnly || !inf?.problem} set={(v) => setRem({ ...rem, dropInfluential: v })} text={`Re-run without the cases with Cook's D above 1, and compare with all cases${inf?.problem ? "" : " (none found)"}`} />
        {(opts.logDv || rem.logDv) && <Remedy on={!!rem.logDv} disabled={readOnly} set={(v) => setRem({ ...rem, logDv: v })} text="Use the natural log of the outcome (it is right-skewed; effects become percentage changes)" />}
        {(opts.alpha01 || rem.alpha01) && <Remedy on={!!rem.alpha01} disabled={readOnly} set={(v) => setRem({ ...rem, alpha01: v })} text="Use a stricter significance level, α = .01 (small sample with non-normal residuals)" />}
        {opts.squares.length > 0 && (
          <div className="mt-2">
            <span>Add a squared term (the RESET test suggests a curve; only where theory supports it):</span>
            {opts.squares.map((n) => (
              <label key={n} className="ml-3 inline-flex items-center gap-1.5">
                <input type="checkbox" disabled={readOnly} checked={!!rem.squares?.includes(n)} onChange={(e) => setRem({ ...rem, squares: e.target.checked ? [...(rem.squares ?? []), n] : (rem.squares ?? []).filter((x) => x !== n) })} />
                {n}
              </label>
            ))}
          </div>
        )}
        {opts.jointTest.length > 0 && (
          <Remedy on={(rem.jointTest ?? []).length > 0} disabled={readOnly} set={(v) => setRem({ ...rem, jointTest: v ? opts.jointTest : [] })} text={`Test ${opts.jointTest.join(" and ")} jointly (they are highly correlated)`} />
        )}
        {!readOnly && JSON.stringify(rem) !== JSON.stringify(ctx.state.remedies) && (
          <button type="button" className="btn-outline mt-3" disabled={ctx.busy} onClick={() => ctx.act(() => olsRemediesAction(ctx.sessionId, rem))}>
            Save the remedies
          </button>
        )}
      </div>
    </div>
  );
}

function Remedy({ on, set, text, disabled }: { on: boolean; set: (v: boolean) => void; text: string; disabled?: boolean }) {
  return (
    <label className="mt-1.5 flex items-start gap-2">
      <input type="checkbox" className="mt-1" disabled={disabled} checked={on} onChange={(e) => set(e.target.checked)} />
      <span>{text}</span>
    </label>
  );
}

function FinalResults({ ctx, p }: { ctx: Ctx; p: Record<string, unknown> }) {
  const { state, sessionId, act, busy } = ctx;
  const interp = p.interpretation as { fit: string; terms: { term: string; significant: boolean; text: string }[] };
  const generated = {
    results: [interp.fit, ...interp.terms.filter((t) => t.significant).map((t) => t.text)],
    diagnostics: (p.diagnosticsText as string) ?? "",
    lay: (p.lay as string) ?? "",
    methods: methodsText(state, state.results.describe?.payload.n as number | undefined),
  };
  const [t, setT] = useState({ results: state.texts?.results ?? generated.results, diagnostics: state.texts?.diagnostics ?? generated.diagnostics, lay: state.texts?.lay ?? generated.lay, methods: state.texts?.methods ?? generated.methods });
  const dirty = JSON.stringify(t) !== JSON.stringify({ results: state.texts?.results ?? generated.results, diagnostics: state.texts?.diagnostics ?? generated.diagnostics, lay: state.texts?.lay ?? generated.lay, methods: state.texts?.methods ?? generated.methods });
  const nonsig = interp.terms.filter((x) => !x.significant);
  return (
    <div className="space-y-6">
      <Tables tables={[p.table3 as Table]} downloads={[["table3", "Table 3 as PNG"]]} sessionId={sessionId} />
      {p.sensitivity ? (
        <Section title="With and without the influential cases">
          <p className="text-[14.5px]">{(p.sensitivity as { sentence: string }).sentence}</p>
          <Tables tables={[(p.sensitivity as { table: Table }).table]} />
        </Section>
      ) : null}
      {p.joint ? <p className="text-[14.5px]">{(p.joint as { sentence: string }).sentence}</p> : null}
      <Section title="Results">
        {t.results.map((r, i) => (
          <textarea key={i} className="field min-h-[70px] text-[14.5px]" value={r} onChange={(e) => setT({ ...t, results: t.results.map((x, j) => (j === i ? e.target.value : x)) })} />
        ))}
        {nonsig.length > 0 && <p className="text-[13.5px] text-ink-muted">Not interpreted (not significant): {nonsig.map((x) => x.term).join(", ")}.</p>}
      </Section>
      <Section title="Diagnostics paragraph">
        <textarea className="field min-h-[140px] text-[14.5px]" value={t.diagnostics} onChange={(e) => setT({ ...t, diagnostics: e.target.value })} />
      </Section>
      <Section title="In plain words (lay summary)">
        <textarea className="field min-h-[80px] text-[14.5px]" value={t.lay} onChange={(e) => setT({ ...t, lay: e.target.value })} />
      </Section>
      <Section title="Data and methods">
        <textarea className="field min-h-[140px] text-[14.5px]" value={t.methods} onChange={(e) => setT({ ...t, methods: e.target.value })} />
      </Section>
      {((p.defense as { q: string; a: string }[] | undefined) ?? []).length > 0 && (
        <Section title="Questions you may be asked">
          <dl className="space-y-2 text-[14.5px]">
            {(p.defense as { q: string; a: string }[]).map((d) => (
              <div key={d.q}>
                <dt className="font-bold">{d.q}</dt>
                <dd className="text-ink-muted">{d.a}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      <p className="text-[13.5px] text-ink-muted">The text is built from the course's templates and the model's own numbers. Edit the wording freely; if you change a number, check it against Table 3.</p>
      <div className="flex flex-wrap gap-2">
        {dirty && (
          <button type="button" className="btn-outline" disabled={busy} onClick={() => act(() => olsTextsAction(sessionId, t))}>
            Save the text
          </button>
        )}
        <a className="btn-primary no-underline" href={`/api/stats/${sessionId}/ols?file=report`}>
          Word report
        </a>
        <a className="btn-outline no-underline" href={`/api/stats/${sessionId}/ols?file=dofile`}>
          Do-file
        </a>
      </div>
    </div>
  );
}

// ───────── shared ─────────

function Approve({ ctx, stage, inline }: { ctx: Ctx; stage: Stage; inline?: boolean }) {
  if (ctx.state.approved[stage]) return null;
  const btn = (
    <button type="button" className="btn-primary" disabled={ctx.busy} onClick={() => ctx.act(() => olsApproveAction(ctx.sessionId, stage))}>
      {stage === "final" ? "Approve the final model" : "Approve and continue →"}
    </button>
  );
  return inline ? btn : <div className="flex justify-end border-t border-line pt-5">{btn}</div>;
}

function Commands({ list }: { list: string[] }) {
  return (
    <div className="rounded-xl bg-[#16261e] px-4 py-3">
      <div className="mb-1.5 text-[12px] font-bold tracking-wide text-[#8fbfa3] uppercase">Stata commands</div>
      <pre className="overflow-x-auto font-mono text-[12.5px] leading-[1.5] whitespace-pre text-white">{list.join("\n")}</pre>
    </div>
  );
}

function Logs({ out, open }: { out?: Out[]; open?: boolean }) {
  if (!out?.length) return null;
  return (
    <details open={open} className="rounded-xl bg-[#16261e] px-4 py-3">
      <summary className="cursor-pointer text-[13px] font-bold text-[#8fbfa3]">Stata output ({out.length} commands)</summary>
      <div className="mt-2 space-y-3">
        {out.map((o, i) => (
          <div key={i}>
            <div className="font-mono text-[13px] text-white">
              <span className="mr-2 text-amber">.</span>
              {o.command}
            </div>
            {o.ok ? o.log ? <StataLog text={o.log} /> : null : <p className="font-mono text-[12.5px] text-[#f7a8a8]">{o.error}</p>}
          </div>
        ))}
      </div>
    </details>
  );
}

function Images({ out }: { out?: Out[] }) {
  const imgs = (out ?? []).flatMap((o) => o.images ?? []);
  if (!imgs.length) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {imgs.map((im) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={im.title} src={`data:image/png;base64,${im.png}`} alt={im.title} className="w-full rounded-lg border border-line" />
      ))}
    </div>
  );
}

function Tables({ tables, downloads, sessionId }: { tables: Table[]; downloads?: [string, string][]; sessionId?: string }) {
  return (
    <div className="space-y-3">
      {tables.filter(Boolean).map((t, i) => {
        const num = t.title.match(/^Table (\w+)\./)?.[1];
        return <ApaTable key={i} n={num ?? i + 1} table={{ ...t, title: t.title.replace(/^Table\s*\w*\.\s*/, ""), note: t.note.replace(/^Note\.\s*/, "") }} />;
      })}
      {downloads && sessionId && (
        <div className="flex flex-wrap gap-3 text-sm">
          {downloads.map(([f, l]) => (
            <a key={f} href={`/api/stats/${sessionId}/ols?file=${f}`} className="underline">
              {l}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <h3 className="font-display text-[18px] font-bold">{title}</h3>
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[14px] font-bold">{label}</span>
      {hint && <span className="mt-0.5 block text-[13px] text-ink-muted">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}

function StageLog({ state }: { state: OlsState }) {
  return (
    <details className="mt-4 rounded-[20px] border border-line bg-white p-5">
      <summary className="cursor-pointer font-bold">Decision log ({state.log.length})</summary>
      <ol className="mt-3 space-y-2 text-[14px]">
        {state.log.map((l, i) => (
          <li key={i}>
            <b>
              {STAGE_INFO[l.stage].letter}. {STAGE_INFO[l.stage].title}
            </b>{" "}
            <span className="text-ink-muted">({new Date(l.at).toLocaleString()})</span>
            <div>{l.text}</div>
          </li>
        ))}
      </ol>
    </details>
  );
}
