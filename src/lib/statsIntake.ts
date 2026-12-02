/**
 * The Statistics Assistant's intake funnel: what the user wants to do with an uploaded dataset, before any analysis.
 * Purpose → how the data was collected → documents → variables (or a plain description) → review the drafted plan.
 * Pure rules here; storage and AI in src/server/statsIntake.ts.
 */

export const PURPOSES = {
  thesis: "Analysis for a thesis or dissertation",
  paper: "Analysis for a research paper",
  organisation: "Analysis for an organisation",
  other: "Something else",
} as const;
export type Purpose = keyof typeof PURPOSES;

export type DocKind = "INSTRUMENT" | "CODEBOOK";

export type Findings = {
  /** two to four plain sentences on what was read from the questionnaire or codebook */
  summary: string[];
  suggestion: { outcome: string[]; predictors: string[]; controls: string[] };
};

export type Intake = {
  /** open: the funnel shows; done: the workspace shows; sample: the sample dataset skips the funnel */
  status: "open" | "done" | "sample";
  step: number;
  purpose?: Purpose;
  purposeOther?: string;
  source?: "primary" | "secondary";
  sourceName?: string;
  collected?: string;
  findings?: Findings;
  mode?: "form" | "describe";
  researchQuestion?: string;
  outcome?: string[];
  predictors?: string[];
  controls?: string[];
  notes?: string;
  description?: string;
  planRunId?: string;
  completedAt?: string;
};

export const STEPS = ["Purpose", "Data source", "Documents", "Variables", "Review"] as const;
export const LAST_STEP = STEPS.length - 1;

/** null = the step is complete; otherwise what is still missing, in the words shown to the user. */
export function stepProblem(intake: Intake, step: number, docs: { kind: DocKind }[]): string | null {
  switch (step) {
    case 0:
      if (!intake.purpose) return "Choose what you want to do with your data.";
      if (intake.purpose === "other" && !intake.purposeOther?.trim()) return "Tell us what you want to do.";
      return null;
    case 1:
      return intake.source ? null : "Tell us how your data was collected.";
    case 2:
      if (intake.source === "secondary") return intake.sourceName?.trim() ? null : "Tell us where the data comes from.";
      // primary data: the questionnaire or interview guide is required, so nothing is guessed
      return docs.some((d) => d.kind === "INSTRUMENT") ? null : "Upload your questionnaire or interview guide to continue.";
    case 3:
      if (intake.mode === "describe") return (intake.description?.trim().length ?? 0) >= 20 ? null : "Describe what you want to find out in a sentence or two.";
      if (!intake.researchQuestion?.trim() && !intake.outcome?.length) return "Add your research question or choose your outcome.";
      return null;
    default:
      return null;
  }
}

/** The furthest step the user may open: every step before it is complete. */
export function reachable(intake: Intake, docs: { kind: DocKind }[]): number {
  for (let s = 0; s < LAST_STEP; s++) if (stepProblem(intake, s, docs)) return s;
  return LAST_STEP;
}

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const list = (xs: string[] | undefined) => (xs?.length ? xs.join(", ") : "");

/** What the user told us, for the analysis planner's prompt. Documents are added separately. */
export function studyBrief(intake: Intake | null | undefined): string {
  if (!intake || intake.status === "sample") return "";
  const lines: string[] = [];
  if (intake.purpose) lines.push(`Purpose: ${intake.purpose === "other" ? clip(intake.purposeOther, 300) || "other" : PURPOSES[intake.purpose]}`);
  if (intake.source === "secondary") lines.push(`Data: secondary, from ${clip(intake.sourceName, 200) || "an existing source"}`);
  if (intake.source === "primary") lines.push(`Data: primary, collected by the researcher${intake.collected ? ` (${clip(intake.collected, 300)})` : ""}`);
  if (intake.mode === "describe" && intake.description) lines.push(`What they want, in their words: ${clip(intake.description, 2000)}`);
  if (intake.researchQuestion) lines.push(`Research question: ${clip(intake.researchQuestion, 600)}`);
  if (intake.outcome?.length) lines.push(`Outcome: ${list(intake.outcome)}`);
  if (intake.predictors?.length) lines.push(`Main predictors: ${list(intake.predictors)}`);
  if (intake.controls?.length) lines.push(`Controls: ${list(intake.controls)}`);
  if (intake.notes) lines.push(`How they defined their concepts: ${clip(intake.notes, 1000)}`);
  return lines.join("\n");
}

/** The request the full-analysis planner receives when the user drafts their plan. */
export function planRequest(intake: Intake): string {
  if (intake.mode === "describe") return clip(intake.description, 3500);
  const parts = [intake.researchQuestion ? clip(intake.researchQuestion, 600) : `Explain ${list(intake.outcome)}`];
  if (intake.outcome?.length) parts.push(`Outcome: ${list(intake.outcome)}.`);
  if (intake.predictors?.length) parts.push(`Main predictors: ${list(intake.predictors)}.`);
  if (intake.controls?.length) parts.push(`Controls: ${list(intake.controls)}.`);
  if (intake.notes) parts.push(clip(intake.notes, 800));
  return parts.join(" ");
}

/** The "* Step N: title" comment lines of a full-analysis plan, as plain titles for the review screen. */
export function planSteps(commands: string[]): string[] {
  return commands.map((c) => c.match(/^\*\s*Step\s*\d+\s*[:.]\s*(.+)$/i)?.[1]?.trim()).filter((t): t is string => !!t);
}

/** Only the keys a user may set from the funnel, each checked and trimmed. */
export function cleanPatch(raw: Record<string, unknown>, variables: string[]): Partial<Intake> {
  const out: Partial<Intake> = {};
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : undefined);
  const known = new Set(variables);
  const vars = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && known.has(x)))].slice(0, 30) : undefined);
  if (typeof raw.step === "number" && raw.step >= 0 && raw.step <= LAST_STEP) out.step = Math.floor(raw.step);
  if (typeof raw.purpose === "string" && raw.purpose in PURPOSES) out.purpose = raw.purpose as Purpose;
  if (raw.source === "primary" || raw.source === "secondary") out.source = raw.source;
  if (raw.mode === "form" || raw.mode === "describe") out.mode = raw.mode;
  for (const [k, n] of [["purposeOther", 300], ["sourceName", 200], ["collected", 300], ["researchQuestion", 600], ["notes", 1000], ["description", 4000]] as const) {
    const v = str(raw[k], n);
    if (v !== undefined) out[k] = v;
  }
  for (const k of ["outcome", "predictors", "controls"] as const) {
    const v = vars(raw[k]);
    if (v) out[k] = v;
  }
  return out;
}
