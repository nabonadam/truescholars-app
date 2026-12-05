/**
 * Paper to Data: shared types and the checks that decide which answers a person must look at.
 * Used on the server (reading, export) and in the browser (review screen), so no server imports here.
 */

export type VarType = "single" | "multi" | "number" | "text" | "date";
export type Option = { code: number; label: string };

/** One variable in the codebook, built from the blank questionnaire and approved by the client. */
export type P2dVar = {
  name: string; // Stata-valid: letter first, letters/digits/_ only, ≤ 28 characters (room for _code suffixes)
  label: string; // the question as printed (short)
  page: number; // page of the questionnaire it is on, 1-based
  type: VarType;
  options?: Option[]; // single and multi
  min?: number; // number
  max?: number;
  required?: boolean;
  isId?: boolean; // the respondent's serial number / questionnaire ID
  skip?: { var: string; values: number[] }; // only asked when `var` is one of `values`
};

export type Conf = "high" | "medium" | "low";
export type Box = { p: number; x: number; y: number; w: number; h: number }; // page (1-based) and 0–1000 coordinates

/** One answer read from the paper. */
export type P2dCell = {
  v: number | number[] | string | null; // code, codes (multi), number, text or date (YYYY-MM-DD); null = left blank
  raw?: string; // what is written or marked, in words
  conf: Conf;
  box?: Box;
  note?: string; // why the reader was unsure
  second?: number | number[] | string | null; // the second reading, when double-checking
  ok?: boolean; // a person confirmed or corrected it
  edited?: boolean; // a person changed the value
};

export const VAR_TYPES: { id: VarType; label: string }[] = [
  { id: "single", label: "One choice" },
  { id: "multi", label: "Several choices" },
  { id: "number", label: "Number" },
  { id: "text", label: "Text" },
  { id: "date", label: "Date" },
];

/** Makes a Stata/SPSS-safe variable name. */
export function safeName(s: string, taken: Set<string> = new Set()): string {
  let n = s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").replace(/_+/g, "_");
  if (!n) n = "q";
  if (!/^[a-z]/.test(n)) n = `q${n}`;
  n = n.slice(0, 28);
  let out = n;
  for (let i = 2; taken.has(out); i++) out = `${n}_${i}`;
  return out;
}

export const sameValue = (a: P2dCell["v"] | undefined, b: P2dCell["v"] | undefined) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const norm = (v: P2dCell["v"] | undefined) => (Array.isArray(v) ? [...v].sort((x, y) => x - y) : typeof v === "string" ? v.trim().toLowerCase() : v ?? null);

export type Flag = { sheetId: string; n: number; var: string; reason: string; hard: boolean };

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/**
 * Every answer that needs a person's eyes, with the reason. "Hard" problems (impossible values, rule
 * breaks) are shown even after a cell was confirmed only if the value still breaks the rule.
 */
export function cellProblems(v: P2dVar, cell: P2dCell | undefined, row: Record<string, P2dCell>, byName: Map<string, P2dVar>): { reason: string; hard: boolean }[] {
  const out: { reason: string; hard: boolean }[] = [];
  const val = cell?.v ?? null;
  const blank = val === null || val === "" || (Array.isArray(val) && val.length === 0);
  const asked = !v.skip || (() => {
    const s = row[v.skip.var]?.v;
    return isNum(s) ? v.skip.values.includes(s) : Array.isArray(s) ? s.some((x) => v.skip!.values.includes(x)) : s === null || s === undefined ? true : false;
  })();
  const codes = new Set((v.options ?? []).map((o) => o.code));
  if (!blank) {
    if (v.type === "single") {
      if (Array.isArray(val)) out.push({ reason: `${val.length} boxes marked where only one is allowed`, hard: true });
      else if (!isNum(val) || !codes.has(val)) out.push({ reason: `"${val}" isn't one of the answer codes`, hard: true });
    } else if (v.type === "multi") {
      const arr = Array.isArray(val) ? val : [val];
      const bad = arr.filter((x) => !isNum(x) || !codes.has(x as number));
      if (bad.length) out.push({ reason: `${bad.join(", ")} isn't one of the answer codes`, hard: true });
    } else if (v.type === "number") {
      if (!isNum(val)) out.push({ reason: `"${val}" isn't a number`, hard: true });
      else if ((v.min !== undefined && val < v.min) || (v.max !== undefined && val > v.max)) out.push({ reason: `${val} is outside the allowed range (${v.min ?? "…"} to ${v.max ?? "…"})`, hard: true });
    } else if (v.type === "date") {
      if (typeof val !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(val) || Number.isNaN(Date.parse(val))) out.push({ reason: `"${val}" isn't a full date`, hard: true });
    }
    if (v.skip && !asked) {
      const s = byName.get(v.skip.var);
      out.push({ reason: `answered, but should have been skipped (${s?.name ?? v.skip.var} isn't ${v.skip.values.join(" or ")})`, hard: true });
    }
  } else if (v.required && asked) {
    out.push({ reason: "left blank, but it should always be answered", hard: false });
  }
  if (cell && !cell.ok) {
    if (cell.second !== undefined && !sameValue(cell.v, cell.second)) out.push({ reason: `the two readings differ (${show(cell.v)} vs ${show(cell.second)})`, hard: false });
    else if (cell.conf !== "high") out.push({ reason: cell.note ? `the reader wasn't sure: ${cell.note}` : "the reader wasn't sure", hard: false });
  }
  // a person's confirmation settles soft doubts; impossible values stay flagged until they are fixed
  return cell?.ok ? out.filter((p) => p.hard) : out;
}

export const show = (v: P2dCell["v"] | undefined) => (v === null || v === undefined || v === "" ? "blank" : Array.isArray(v) ? (v.length ? v.join(" + ") : "blank") : String(v));

/** All flags across a project, including duplicate respondent IDs. */
export function allFlags(codebook: P2dVar[], sheets: { id: string; n: number; status: string; values: Record<string, P2dCell> }[]): Flag[] {
  const byName = new Map(codebook.map((v) => [v.name, v]));
  const flags: Flag[] = [];
  const idVar = codebook.find((v) => v.isId);
  const seen = new Map<string, number>();
  for (const s of sheets) {
    if (s.status !== "done") continue;
    for (const v of codebook) for (const p of cellProblems(v, s.values[v.name], s.values, byName)) flags.push({ sheetId: s.id, n: s.n, var: v.name, ...p });
    if (idVar) {
      const id = s.values[idVar.name]?.v;
      if (id !== null && id !== undefined && id !== "") {
        const k = String(id);
        if (seen.has(k)) flags.push({ sheetId: s.id, n: s.n, var: idVar.name, reason: `the same ID (${k}) is on form ${seen.get(k)}`, hard: true });
        else seen.set(k, s.n);
      }
    }
  }
  return flags;
}

/** The dataset's columns: one per variable, and one 0/1 column per option of a several-choices question. */
export function columns(codebook: P2dVar[]): { name: string; label: string; from: string; code?: number; labels?: Record<number, string>; kind: "num" | "str" }[] {
  const out: ReturnType<typeof columns> = [];
  for (const v of codebook) {
    if (v.type === "multi") {
      for (const o of v.options ?? []) out.push({ name: `${v.name}_${o.code}`.slice(0, 32), label: `${v.label}: ${o.label}`.slice(0, 80), from: v.name, code: o.code, labels: { 0: "No", 1: "Yes" }, kind: "num" });
    } else {
      out.push({
        name: v.name,
        label: v.label.slice(0, 80),
        from: v.name,
        labels: v.type === "single" ? Object.fromEntries((v.options ?? []).map((o) => [o.code, o.label])) : undefined,
        kind: v.type === "single" || v.type === "number" ? "num" : "str",
      });
    }
  }
  return out;
}

/** One row of values for export. Blank or impossible values are left empty, never guessed. */
export function rowValues(codebook: P2dVar[], values: Record<string, P2dCell>): (number | string | null)[] {
  const out: (number | string | null)[] = [];
  for (const c of columns(codebook)) {
    const v = values[c.from]?.v ?? null;
    const t = codebook.find((x) => x.name === c.from)!;
    if (t.type === "multi") {
      const arr = Array.isArray(v) ? v : isNum(v) ? [v] : [];
      // a question left blank stays missing; once anything is ticked, unticked options are 0
      out.push(arr.length === 0 ? null : arr.includes(c.code!) ? 1 : 0);
    } else if (c.kind === "num") out.push(isNum(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
    else out.push(v === null ? null : Array.isArray(v) ? v.join(" ") : String(v));
  }
  return out;
}
