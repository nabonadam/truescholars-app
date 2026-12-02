/**
 * The OLS analyst: a dedicated, step-by-step linear regression for people who know they want OLS.
 * It follows one established workflow (SO 8273, phases A–H) and the user decides at every stage;
 * the engine (stats/engine/ols.py) runs the commands and builds every table and sentence from its own numbers.
 */

export const STAGES = ["question", "inspect", "prepare", "describe", "screen", "models", "diagnose", "final"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_INFO: Record<Stage, { letter: string; title: string; goal: string }> = {
  question: { letter: "A", title: "Question and measurement", goal: "Name the outcome and predictors, their levels of measurement, and the hypotheses." },
  inspect: { letter: "B", title: "Inspect the data", goal: "See how every variable is coded before changing anything." },
  prepare: { letter: "C", title: "Prepare variables", goal: "Send missing-data codes to missing and build dummies, in new variables." },
  describe: { letter: "D", title: "Describe", goal: "Each variable's centre, spread and shape on the analytic sample (Table 1)." },
  screen: { letter: "E", title: "Bivariate tests", goal: "Test each predictor against the outcome with the test its level calls for." },
  models: { letter: "F", title: "Build the models", goal: "Correlations (Table 2), then the bivariate, main-effects and interaction models." },
  diagnose: { letter: "G", title: "Diagnostics", goal: "Check the OLS assumptions on the main-effects model and choose remedies." },
  final: { letter: "H", title: "Final model and report", goal: "The final model with the remedies, Table 3, and the write-up." },
};

export type Level = "binary" | "nominal" | "ordinal" | "interval";
export const LEVELS: { value: Level; label: string; hint: string }[] = [
  { value: "binary", label: "Binary", hint: "Two groups (yes/no, female/male)" },
  { value: "nominal", label: "Nominal", hint: "Categories with no order (region, religion)" },
  { value: "ordinal", label: "Ordinal", hint: "Ordered categories (education level, Likert)" },
  { value: "interval", label: "Interval/ratio", hint: "Equal units (age, income, 0–100 score)" },
];

export type OlsVar = {
  name: string; // the analysis variable (a prepared copy once Phase C has run)
  source?: string; // the original variable, when Phase C built a new one
  level: Level;
  role: "focal" | "control";
  base?: number | null; // reference group (binary and categorical)
  asContinuous?: boolean; // ordinal: enter as a number (default) or as categories
  test?: "ttest" | "anova" | "pwcorr"; // Phase E: the user's choice when it differs from the rule
  direction?: "two" | "positive" | "negative"; // focal: Ha
  logged?: boolean; // the natural log of the source (Phase C): read as percentage changes
};

export type ProfileValue = { value: number; label: string; n: number; missingCode: boolean };
export type ProfileItem = {
  name: string;
  label: string;
  numeric: boolean;
  nonmissing: number;
  distinct?: number;
  min?: number | null;
  max?: number | null;
  values: ProfileValue[];
  missingCodes: { value: number; label: string; n: number }[];
  suggested: Level | "constant";
  reason: string;
  labelSet?: string | null;
};

export type PrepKind = "missing" | "range" | "dummy" | "recode" | "reverse" | "index" | "log" | "rescale" | "compute" | "construct";
export const PREP_KINDS: { kind: PrepKind; title: string; when: string; source: boolean }[] = [
  { kind: "missing", title: "Set missing-data codes to missing", when: "Refused, don't know, not asked, or codes like 99", source: true },
  { kind: "range", title: "Set impossible values to missing", when: "Values that can't be real (age = 140)", source: true },
  { kind: "dummy", title: "Build a 0/1 dummy", when: "A group of interest against a comparison group", source: true },
  { kind: "recode", title: "Collapse or reorder categories", when: "Too many or sparse categories, or values out of order", source: true },
  { kind: "reverse", title: "Reverse the scale", when: "An item scored in the opposite direction", source: true },
  { kind: "index", title: "Additive index", when: "Several items measure one concept", source: false },
  { kind: "log", title: "Log transform", when: "A right-skewed variable such as income", source: true },
  { kind: "rescale", title: "Rescale", when: "Change units (e.g. income in thousands)", source: true },
  { kind: "compute", title: "Difference or combination", when: "A new measure from existing ones (x − y)", source: false },
  { kind: "construct", title: "Build categories from conditions", when: "One ordered variable from several items (e.g. immigrant generation)", source: false },
];

/** How a new variable from Phase C enters the model: in place of the variable it came from, as a new predictor, or as the outcome. */
export type PrepUse = { as: "replace" | "outcome" | "focal" | "control" | "none"; replaces?: string; level?: Level; base?: number | null };

export type PrepItem = {
  kind?: PrepKind;
  name: string; // the source variable (empty for index, compute and construct)
  newName?: string;
  label?: string;
  missing?: number[];
  min?: number | null;
  max?: number | null;
  dummy?: { newName: string; group1: number[]; group0: number[]; label1: string; label0: string } | null;
  groups?: { values: number[]; to: number; label: string }[];
  rest?: "keep" | "missing";
  items?: { name: string; reverse?: boolean }[];
  op?: "/" | "*";
  factor?: number;
  expression?: string;
  rules?: { value: number; condition: string; label: string }[];
  use?: PrepUse;
};

export type Remedies = { robust: boolean; dropInfluential: boolean; logDv?: boolean; alpha01?: boolean; squares?: string[]; jointTest?: string[] };

export type Table = { title: string; columns: string[]; rows: string[][]; note: string; groups: number[] };
export type Check = {
  key: string;
  title: string;
  method: string;
  numbers: Record<string, unknown>;
  problem: boolean;
  finding: string;
  remedies: string[];
  optional?: boolean;
};

export type StageResult = { runId: string; at: string; payload: Record<string, unknown> };

export type OlsState = {
  stage: Stage;
  mode?: "general"; // kept for older saved states; the analyst has one set of conventions
  question: string;
  unit: string;
  dv: string;
  dvLevel?: Level;
  dvSource?: string;
  vars: OlsVar[];
  labels: Record<string, string>;
  interaction: { x: string; z: string } | null;
  sampleIf: string;
  weight: { var: string; kind: "pw" } | null;
  alpha: number;
  vifCut: number;
  remedies: Remedies;
  options?: { beta?: boolean; nestedF?: boolean };
  dvLog?: boolean; // the outcome was log-transformed in Phase C
  profile?: ProfileItem[];
  results: Partial<Record<Stage, StageResult>>;
  approved: Partial<Record<Stage, string>>;
  log: { stage: Stage; at: string; text: string }[];
  texts?: { results?: string[]; diagnostics?: string; lay?: string; methods?: string }; // the user's edits to the write-up
};

export const emptyState = (): OlsState => ({
  stage: "question",
  question: "",
  unit: "individuals",
  dv: "",
  vars: [],
  labels: {},
  interaction: null,
  sampleIf: "",
  weight: null,
  alpha: 0.05,
  vifCut: 10,
  remedies: { robust: false, dropInfluential: false },
  results: {},
  approved: {},
  log: [],
});

export const stageIndex = (s: Stage) => STAGES.indexOf(s);

/** Can this variable be the outcome of OLS? (Phase A: "Can OLS be used?") Mirrors ols_allowed in the engine. */
export function olsAllowed(level: Level | "constant", distinct?: number): { ok: boolean; why: string } {
  if (level === "interval") return { ok: true, why: "An interval/ratio outcome: OLS fits." };
  if (level === "ordinal" && (distinct ?? 0) >= 5) return { ok: true, why: `An ordinal scale with ${distinct} points can be treated as continuous; the methods will say so.` };
  if (level === "binary") return { ok: false, why: "A yes/no outcome needs a logistic regression, not OLS. Use the Statistics Assistant for that." };
  if (level === "nominal") return { ok: false, why: "Unordered categories can't be the outcome of OLS (a multinomial model is needed)." };
  if (level === "constant") return { ok: false, why: "The outcome has only one value." };
  return { ok: false, why: "An ordinal outcome with few points is not suited to OLS (an ordered logit is)." };
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
// The engine runs conditions as Stata expressions; keep them to names, numbers and operators.
const SAFE_IF = /^[A-Za-z0-9_ .<>=!&|()~-]*$/;

/** What blocks approving Phase A, in plain words (empty when it can be approved). */
export function questionProblems(s: OlsState): string[] {
  const out: string[] = [];
  if (s.question.trim().length < 15) out.push("Write the research question (one sentence naming the outcome and the main predictor).");
  if (!s.dv) out.push("Choose the outcome (dependent variable).");
  if (!s.vars.length) out.push("Choose at least one predictor.");
  if (s.vars.some((v) => v.name === s.dv)) out.push("The outcome can't also be a predictor.");
  if (!s.vars.some((v) => v.role === "focal")) out.push("Mark at least one predictor as focal (the one the question is about).");
  if (s.vars.length > 15) out.push("Keep the model to 15 predictors or fewer.");
  const p = s.profile?.find((x) => x.name === s.dv);
  if (s.dv && !p) out.push("Check the levels of measurement first.");
  if (p) {
    const lvl = s.dvLevel ?? (p.suggested as Level);
    const a = olsAllowed(lvl, p.distinct);
    if (!a.ok) out.push(a.why);
  }
  for (const v of s.vars) {
    if ((v.level === "nominal" || (v.level === "ordinal" && v.asContinuous === false)) && (v.base === undefined || v.base === null)) out.push(`Choose the reference group for ${v.name}.`);
    if (v.level === "binary" && (v.base === undefined || v.base === null)) out.push(`Choose the reference group for ${v.name}.`);
  }
  if (s.interaction) {
    const { x, z } = s.interaction;
    if (!x || !z || x === z) out.push("An interaction needs two different predictors.");
    else if (!s.vars.some((v) => v.name === x) || !s.vars.some((v) => v.name === z)) out.push("Both interaction variables must be predictors in the model.");
  }
  if (s.sampleIf && !SAFE_IF.test(s.sampleIf)) out.push("The sample condition can only use variable names, numbers and operators (e.g. hispanic<=1).");
  if (s.weight && !NAME.test(s.weight.var)) out.push("Choose a weight variable.");
  if (!(s.alpha > 0 && s.alpha < 0.2)) out.push("Alpha must be between 0 and .2 (usually .05).");
  return out;
}

/** The hypotheses, from the user's direction choices (two-tailed unless theory gives a direction). */
export function hypotheses(s: OlsState): string[] {
  const dv = label(s, s.dv);
  return s.vars
    .filter((v) => v.role === "focal")
    .map((v) => {
      const x = label(s, v.name);
      const ha = v.direction === "positive" ? `${x} is positively related to ${dv}` : v.direction === "negative" ? `${x} is negatively related to ${dv}` : `${x} is related to ${dv} (two-tailed)`;
      return `H0: ${x} is not related to ${dv}. Ha: ${ha}.`;
    })
    .concat(
      s.interaction
        ? [`H0: the effect of ${label(s, s.interaction.x)} on ${dv} does not differ by ${label(s, s.interaction.z)}. Ha: it differs (two-tailed).`]
        : [],
    );
}

export function label(s: Pick<OlsState, "labels">, name: string) {
  return s.labels[name] || name;
}

/** The spec the engine needs: the user's decisions, nothing else. */
export function engineSpec(s: OlsState, diagnostics?: unknown) {
  return {
    dv: s.dv,
    vars: s.vars.map((v) => ({ name: v.name, level: v.level, role: v.role, base: v.base ?? null, asContinuous: v.asContinuous ?? true, test: v.test, logged: !!v.logged })),
    interaction: s.interaction,
    sampleIf: s.sampleIf.trim(),
    weight: s.weight,
    alpha: s.alpha,
    vifCut: s.vifCut,
    mode: "general",
    labels: s.labels,
    remedies: s.remedies,
    options: s.options ?? {},
    dvLog: !!s.dvLog,
    ...(diagnostics ? { diagnostics } : {}),
  };
}

/**
 * The methods section's data-and-analysis paragraphs, from the decisions in the stage log. Deterministic,
 * so it always says what was actually done.
 */
export function methodsText(s: OlsState, n?: number) {
  const dv = label(s, s.dv);
  const parts: string[] = [];
  const lvl = (v: OlsVar) => (v.level === "ordinal" ? (v.asContinuous === false ? "ordinal, entered as categories" : "ordinal, treated as continuous") : v.level === "interval" ? "interval" : v.level);
  parts.push(
    `The dependent variable is ${dv}${s.dvSource && s.dvSource !== s.dv ? ` (prepared from ${s.dvSource})` : ""}${s.dvLog ? ", on the natural-log scale" : ""}. ` +
      `The independent variables are ${s.vars.map((v) => `${label(s, v.name)} (${lvl(v)}${v.role === "focal" ? ", focal" : ""})`).join(", ")}.`,
  );
  const refName = (v: OlsVar) => {
    const val = s.profile?.find((p) => p.name === (v.source ?? v.name))?.values.find((x) => x.value === v.base);
    return val?.label ? val.label : `value ${v.base}`;
  };
  const prep = (s.results.prepare?.payload.commands as string[] | undefined)?.filter((c) => /^(recode|generate|replace)/.test(c)) ?? [];
  if (prep.length) parts.push(`Variables were prepared in new variables, leaving the originals unchanged (${prep.length} Stata command${prep.length === 1 ? "" : "s"}; see the do-file).`);
  const refs = s.vars.filter((v) => v.level === "binary" || v.level === "nominal" || v.asContinuous === false).map((v) => `${label(s, v.name)} (reference: ${refName(v)})`);
  if (refs.length) parts.push(`Categorical predictors are compared with a reference group: ${refs.join("; ")}.`);
  parts.push(
    `The analytic sample ${s.sampleIf ? `is restricted to cases where ${s.sampleIf} and ` : ""}includes cases with valid values on every model variable (listwise deletion)${n ? `, N = ${n.toLocaleString("en-US")}` : ""}.`,
  );
  const steps = [
    "Each variable was described on the analytic sample",
    "each predictor was tested against the outcome with the bivariate test its level of measurement calls for (two-sample t-test, one-way ANOVA or Pearson's r)",
    "a bivariate regression of the focal predictor was followed by a main-effects multiple regression",
  ];
  if (s.interaction) steps.push(`and a model adding the ${label(s, s.interaction.x)} × ${label(s, s.interaction.z)} interaction`);
  parts.push(`${steps.join("; ")}.`);
  const rem: string[] = [];
  if (s.remedies.robust) rem.push("robust (Huber–White) standard errors");
  if (s.remedies.dropInfluential) rem.push("cases with Cook's D above 1 removed (the model with all cases was also estimated for comparison)");
  if (s.remedies.logDv) rem.push("the natural log of the outcome");
  if (s.remedies.squares?.length) rem.push(`a squared term for ${s.remedies.squares.map((v) => label(s, v)).join(", ")}`);
  if (s.remedies.alpha01) rem.push("a stricter significance level (α = .01)");
  parts.push(
    `Regression diagnostics (multicollinearity, influential cases, heteroskedasticity and normality of residuals) were run on the main-effects model. The final model ${s.interaction ? "includes the interaction" : "is the main-effects model"}${rem.length ? ` with ${rem.join(" and ")}` : ""}${s.weight ? `, weighted by ${s.weight.var}` : ""}. Significance was assessed at α = ${String(s.remedies.alpha01 ? 0.01 : s.alpha).replace(/^0/, "")}.`,
  );
  return parts.join(" ");
}
