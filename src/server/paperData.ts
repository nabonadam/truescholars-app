/**
 * Paper to Data: turns filled-in paper questionnaires into a clean dataset.
 *
 * 1. The client uploads the blank questionnaire; Claude builds a codebook (variables, answer codes,
 *    ranges, skip rules) that the client checks and approves. Reading against a known codebook is what
 *    keeps the data accurate: the reader matches marks to codes instead of guessing what they mean.
 * 2. The client uploads the filled-in forms (photos or scans). Pages are grouped into respondents in
 *    upload order, `pagesPerForm` at a time.
 * 3. Each form is read page by page against the codebook. Every answer carries a confidence level and
 *    the box on the page where it was found, so a person can check it against the paper. Optionally
 *    every form is read twice and any disagreement is flagged.
 * 4. Checks (impossible codes, out-of-range numbers, skip-rule breaks, duplicate IDs, doubtful readings)
 *    decide which answers a person must look at. Nothing is guessed: unclear answers stay flagged.
 */

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { gzipSync } from "node:zlib";
import type { DB } from "@/db";
import { p2dProjects, p2dSheets } from "@/db/schema";
import { type Box, type Conf, type P2dCell, type P2dVar, type VarType, allFlags, columns, rowValues, safeName } from "@/lib/paperData";
import { AI_PAUSED, isAccountProblem, reportAiOutage } from "./aiOutage";
import { parseJson } from "./qualAnalysis";
import { deleteAudio, deleteAudioPrefix, getAudio, putAudio } from "./qualStorage";
import { QuotaError, countUnit, guardAi, recordTokens } from "./usage";

export class P2dError extends Error {}

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_FORM_PAGES = 12;
export const MAX_VARS = 400;

export type Project = typeof p2dProjects.$inferSelect;
export type Sheet = Omit<typeof p2dSheets.$inferSelect, "values" | "pageKeys"> & { values: Record<string, P2dCell>; pageKeys: string[] };

const keysOf = (j: unknown) => (Array.isArray(j) ? (j as string[]) : []);
const asSheet = (s: typeof p2dSheets.$inferSelect): Sheet => ({ ...s, values: (s.values ?? {}) as Record<string, P2dCell>, pageKeys: keysOf(s.pageKeys) });

// ───────── projects ─────────

export async function createProject(db: DB, ownerId: string, title: string) {
  const t = title.trim().slice(0, 120);
  if (t.length < 3) throw new P2dError("Give the project a name (at least 3 characters).");
  const [p] = await db.insert(p2dProjects).values({ ownerId, title: t }).returning({ id: p2dProjects.id });
  return p.id;
}

export async function listProjects(db: DB, ownerId: string) {
  return db
    .select({
      id: p2dProjects.id,
      title: p2dProjects.title,
      updatedAt: p2dProjects.updatedAt,
      approved: p2dProjects.codebookApproved,
      forms: sql<number>`(select count(*) from p2d_sheets s where s.project_id = ${p2dProjects.id})::int`,
    })
    .from(p2dProjects)
    .where(eq(p2dProjects.ownerId, ownerId))
    .orderBy(desc(p2dProjects.updatedAt));
}

export async function getProject(db: DB, ownerId: string, id: string): Promise<(Project & { codebook: P2dVar[]; formKeys: string[]; pendingKeys: string[] }) | null> {
  const [p] = await db.select().from(p2dProjects).where(and(eq(p2dProjects.id, id), eq(p2dProjects.ownerId, ownerId)));
  if (!p) return null;
  return { ...p, codebook: (p.codebook ?? []) as P2dVar[], formKeys: keysOf(p.formKeys), pendingKeys: keysOf(p.pendingKeys) };
}

async function mustOwn(db: DB, ownerId: string, id: string) {
  const p = await getProject(db, ownerId, id);
  if (!p) throw new P2dError("Project not found.");
  return p;
}

export async function listSheets(db: DB, projectId: string): Promise<Sheet[]> {
  return (await db.select().from(p2dSheets).where(eq(p2dSheets.projectId, projectId)).orderBy(asc(p2dSheets.n))).map(asSheet);
}

export async function renameProject(db: DB, ownerId: string, id: string, title: string) {
  await mustOwn(db, ownerId, id);
  const t = title.trim().slice(0, 120);
  if (t.length < 3) throw new P2dError("Give the project a name (at least 3 characters).");
  await db.update(p2dProjects).set({ title: t }).where(eq(p2dProjects.id, id));
}

export async function deleteProject(db: DB, ownerId: string, id: string) {
  await mustOwn(db, ownerId, id);
  await deleteAudioPrefix(db, `p2d/${id}/`).catch((err) => console.error("p2d delete images", err));
  await db.delete(p2dProjects).where(eq(p2dProjects.id, id));
}

export async function setDoubleCheck(db: DB, ownerId: string, id: string, on: boolean) {
  await mustOwn(db, ownerId, id);
  await db.update(p2dProjects).set({ doubleCheck: on }).where(eq(p2dProjects.id, id));
}

// ───────── images ─────────

function imageType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  return null;
}

async function saveImage(db: DB, projectId: string, kind: "form" | "page", bytes: Uint8Array) {
  const type = imageType(bytes);
  if (!type) throw new P2dError("Upload a photo or scan as JPG, PNG or WebP. PDFs are turned into pages in your browser first.");
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new P2dError("That page image is larger than 8 MB.");
  const key = `p2d/${projectId}/${kind}-${crypto.randomUUID()}.${type.split("/")[1]}`;
  await putAudio(db, key, bytes, type);
  return key;
}

/** The image of one page, for its owner only. */
export async function pageImage(db: DB, ownerId: string, projectId: string, key: string) {
  await mustOwn(db, ownerId, projectId);
  if (!key.startsWith(`p2d/${projectId}/`)) return null;
  return getAudio(db, key);
}

// ───────── the blank questionnaire and its codebook ─────────

export async function addFormPage(db: DB, ownerId: string, id: string, bytes: Uint8Array) {
  const p = await mustOwn(db, ownerId, id);
  if (p.formKeys.length >= MAX_FORM_PAGES) throw new P2dError(`A questionnaire can have up to ${MAX_FORM_PAGES} pages.`);
  if (p.codebookApproved) throw new P2dError("The codebook is already approved. Start a new project for a different questionnaire.");
  const key = await saveImage(db, id, "form", bytes);
  await db
    .update(p2dProjects)
    .set({ formKeys: sql`${p2dProjects.formKeys} || ${JSON.stringify([key])}::jsonb`, pagesPerForm: p.formKeys.length + 1 })
    .where(eq(p2dProjects.id, id));
  return { pages: p.formKeys.length + 1 };
}

/** Removes one page of the blank questionnaire (e.g. an interview guide that came in the same PDF). */
export async function removeFormPage(db: DB, ownerId: string, id: string, key: string) {
  const p = await mustOwn(db, ownerId, id);
  if (p.codebookApproved) throw new P2dError("The codebook is already approved, so the questionnaire is locked.");
  const at = p.formKeys.indexOf(key);
  if (at < 0) throw new P2dError("That page isn't part of this questionnaire.");
  const keys = p.formKeys.filter((k) => k !== key);
  // questions on later pages move up a page; questions on the removed page go with it
  const codebook = p.codebook.filter((v) => v.page !== at + 1).map((v) => (v.page > at + 1 ? { ...v, page: v.page - 1 } : v));
  await deleteAudio(db, key).catch(() => undefined);
  await db
    .update(p2dProjects)
    .set({ formKeys: keys, codebook, pagesPerForm: Math.max(1, Math.min(p.pagesPerForm, keys.length)), codebookStatus: codebook.length ? p.codebookStatus : "none" })
    .where(eq(p2dProjects.id, id));
  return { pages: keys.length, removed: p.codebook.length - codebook.length };
}

export async function clearForm(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  if (p.codebookApproved) throw new P2dError("The codebook is already approved.");
  await deleteAudioPrefix(db, `p2d/${id}/form-`).catch(() => undefined);
  await db.update(p2dProjects).set({ formKeys: [], codebook: [], codebookStatus: "none", pagesPerForm: 1 }).where(eq(p2dProjects.id, id));
}

type RawVar = { name?: string; label?: string; page?: number; type?: string; options?: { code?: number | string; label?: string }[]; min?: number; max?: number; required?: boolean; isId?: boolean; skip?: { var?: string; values?: (number | string)[] } };

/** Turns whatever the model returned into a clean, valid codebook. */
export function cleanCodebook(raw: RawVar[], pages: number): P2dVar[] {
  const taken = new Set<string>();
  const renamed = new Map<string, string>();
  const out: P2dVar[] = [];
  for (const r of raw.slice(0, MAX_VARS)) {
    const type = (["single", "multi", "number", "text", "date"].includes(String(r.type)) ? r.type : "text") as VarType;
    const name = safeName(String(r.name ?? r.label ?? "q"), taken);
    taken.add(name);
    if (r.name) renamed.set(String(r.name), name);
    const v: P2dVar = { name, label: String(r.label ?? name).trim().slice(0, 200) || name, page: Math.min(Math.max(1, Math.round(Number(r.page) || 1)), Math.max(1, pages)), type };
    if (type === "single" || type === "multi") {
      const seen = new Set<number>();
      v.options = (r.options ?? [])
        .map((o, i) => ({ code: Number.isFinite(Number(o.code)) ? Math.round(Number(o.code)) : i + 1, label: String(o.label ?? "").trim().slice(0, 120) }))
        .filter((o) => o.label && !seen.has(o.code) && seen.add(o.code));
      if (!v.options.length) v.type = "text";
    }
    if (type === "number") {
      if (Number.isFinite(Number(r.min)) && r.min !== null && r.min !== undefined) v.min = Number(r.min);
      if (Number.isFinite(Number(r.max)) && r.max !== null && r.max !== undefined) v.max = Number(r.max);
    }
    if (r.required) v.required = true;
    if (r.isId) v.isId = true;
    if (r.skip?.var && Array.isArray(r.skip.values)) v.skip = { var: String(r.skip.var), values: r.skip.values.map(Number).filter(Number.isFinite) };
    out.push(v);
  }
  // skip rules point at the cleaned names, and only at questions that come earlier
  for (const [i, v] of out.entries()) {
    if (!v.skip) continue;
    const target = renamed.get(v.skip.var) ?? v.skip.var;
    const at = out.findIndex((x) => x.name === target);
    if (at < 0 || at >= i || !v.skip.values.length) delete v.skip;
    else v.skip.var = target;
  }
  const ids = out.filter((v) => v.isId);
  ids.slice(1).forEach((v) => delete v.isId);
  return out;
}

const CODEBOOK_SYSTEM = `You build codebooks for data entry from blank paper questionnaires used in social, health and education research. You are precise and never invent questions that are not printed.`;

const CODEBOOK_RULES = `Build the codebook for this blank questionnaire (the pages are in order). Return JSON only:
{"vars":[{"name":"q1_sex","label":"Sex of respondent","page":1,"type":"single","options":[{"code":1,"label":"Male"},{"code":2,"label":"Female"}],"required":true}]}

Rules:
- One variable for every item a respondent or interviewer fills in, in printed order. Leave out headings, instructions and consent text.
- Only the questionnaire itself: if the pages also hold a different instrument (an interview guide, a focus group guide, an observation checklist meant for a separate interview), leave those questions out.
- If the form has a questionnaire number, serial number or respondent ID box, include it first with "isId": true (type "number" if it holds digits only, otherwise "text").
- type: "single" (one box/option), "multi" (tick all that apply), "number" (age, counts, amounts), "text" (names, open answers, "specify"), "date".
- Codes: use the codes or numbers printed next to the options. If none are printed, number the options 1, 2, 3… in printed order.
- Rating grids or tables (e.g. statements rated Strongly agree … Strongly disagree): one "single" variable per row, with the column headings as options.
- "Other (please specify)": keep "Other" as an option of the question, and add a separate "text" variable named <name>_oth right after it.
- Numbers: add "min"/"max" only when the limits are obvious from the question (age 0–120, a 1–10 scale, a percentage 0–100).
- Skip instructions ("If No, go to Q10", "Answer only if…"): on every question that is only asked for some answers, add "skip":{"var":"<name of the filter question>","values":[codes that lead to this question]}.
- "required": true for questions everyone must answer (not for skipped or optional ones).
- name: short, lowercase, letters/digits/underscore, starting with a letter, based on the question number and topic (q3_age, q12a_income). Unique.
- label: the question, shortened to at most 80 characters.
- page: the page (1-based) the question is printed on.`;

/** Reads the blank questionnaire and proposes a codebook. */
export async function buildCodebook(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  if (!p.formKeys.length) throw new P2dError("Upload the blank questionnaire first.");
  if (p.codebookApproved) throw new P2dError("The codebook is already approved.");
  const images = await loadImages(db, p.formKeys);
  const out = await visionJson<{ vars?: RawVar[] }>(CODEBOOK_SYSTEM, [...images.flatMap((img, i) => [txt(`Page ${i + 1}:`), img]), txt(CODEBOOK_RULES)], 16000);
  const vars = cleanCodebook(out.vars ?? [], p.formKeys.length);
  if (!vars.length) {
    await db.update(p2dProjects).set({ codebookStatus: "failed" }).where(eq(p2dProjects.id, id));
    throw new P2dError("No questions could be found on those pages. Check that the pages are the questionnaire and clearly photographed, then try again.");
  }
  // a respondent's copy is as long as the last page that holds a question (later pages may be other instruments)
  const per = Math.max(1, ...vars.map((v) => v.page));
  await db.update(p2dProjects).set({ codebook: vars, codebookStatus: "done", pagesPerForm: per }).where(eq(p2dProjects.id, id));
  return vars.length;
}

/** Saves the client's edits to the codebook; `approve` locks it so forms can be read against it. */
export async function saveCodebook(db: DB, ownerId: string, id: string, vars: P2dVar[], opts: { approve?: boolean; pagesPerForm?: number } = {}) {
  const p = await mustOwn(db, ownerId, id);
  if (p.codebookApproved) {
    // after approval only labels and option labels may change, so data already read keeps its meaning
    if (vars.length !== p.codebook.length || vars.some((v, i) => v.name !== p.codebook[i].name || v.type !== p.codebook[i].type || JSON.stringify((v.options ?? []).map((o) => o.code)) !== JSON.stringify((p.codebook[i].options ?? []).map((o) => o.code)))) {
      throw new P2dError("The codebook is approved: you can change labels, ranges and rules, but not names, types or codes.");
    }
  }
  if (!vars.length) throw new P2dError("The codebook has no variables.");
  if (vars.length > MAX_VARS) throw new P2dError(`A codebook can have up to ${MAX_VARS} variables.`);
  const names = new Set<string>();
  for (const v of vars) {
    if (!/^[a-z][a-z0-9_]{0,27}$/.test(v.name)) throw new P2dError(`"${v.name}" isn't a valid variable name: use lowercase letters, digits and _, starting with a letter (up to 28 characters).`);
    if (names.has(v.name)) throw new P2dError(`The name "${v.name}" is used twice.`);
    names.add(v.name);
    if ((v.type === "single" || v.type === "multi") && !(v.options ?? []).length) throw new P2dError(`"${v.name}" needs at least one answer option.`);
    const codes = new Set<number>();
    for (const o of v.options ?? []) {
      if (!Number.isInteger(o.code)) throw new P2dError(`Codes must be whole numbers ("${v.name}").`);
      if (codes.has(o.code)) throw new P2dError(`The code ${o.code} is used twice in "${v.name}".`);
      codes.add(o.code);
    }
    if (v.skip && !names.has(v.skip.var)) throw new P2dError(`"${v.name}" is skipped based on "${v.skip.var}", which must come before it.`);
  }
  const clean = cleanCodebook(vars as RawVar[], Math.max(1, p.formKeys.length));
  // cleanCodebook keeps valid names as they are, so the client's names survive
  const per = Math.max(1, Math.min(MAX_FORM_PAGES, Math.round(opts.pagesPerForm ?? p.pagesPerForm)));
  await db
    .update(p2dProjects)
    .set({ codebook: clean, codebookStatus: "done", pagesPerForm: per, ...(opts.approve ? { codebookApproved: true } : {}) })
    .where(eq(p2dProjects.id, id));
}

// ───────── filled-in forms ─────────

/** Adds one page of a filled-in form. Pages become a form (respondent) every `pagesPerForm` pages. */
export async function addSheetPage(db: DB, ownerId: string, id: string, bytes: Uint8Array) {
  const p = await mustOwn(db, ownerId, id);
  if (!p.codebookApproved) throw new P2dError("Approve the codebook before adding filled-in forms.");
  const key = await saveImage(db, id, "page", bytes);
  const pending = [...p.pendingKeys, key];
  if (pending.length < p.pagesPerForm) {
    await db.update(p2dProjects).set({ pendingKeys: pending }).where(eq(p2dProjects.id, id));
    return { formAdded: false, waiting: pending.length, perForm: p.pagesPerForm };
  }
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${p2dSheets.n}), 0)::int` }).from(p2dSheets).where(eq(p2dSheets.projectId, id));
  await db.insert(p2dSheets).values({ projectId: id, n: n + 1, pageKeys: pending.slice(0, p.pagesPerForm) });
  await db.update(p2dProjects).set({ pendingKeys: pending.slice(p.pagesPerForm) }).where(eq(p2dProjects.id, id));
  return { formAdded: true, waiting: 0, perForm: p.pagesPerForm, n: n + 1 };
}

/** Drops pages uploaded that don't make a full form yet (e.g. a page photographed twice). */
export async function dropPending(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  await db.update(p2dProjects).set({ pendingKeys: [] }).where(eq(p2dProjects.id, id));
  return p.pendingKeys.length;
}

export async function deleteSheet(db: DB, ownerId: string, projectId: string, sheetId: string) {
  await mustOwn(db, ownerId, projectId);
  await db.delete(p2dSheets).where(and(eq(p2dSheets.id, sheetId), eq(p2dSheets.projectId, projectId)));
}

const READ_SYSTEM = `You are a meticulous data-entry clerk. You enter exactly what is marked or written on filled-in paper questionnaires. You never guess, never correct a respondent's answer and never fill a blank from other answers. When you are not sure, you say so.`;

const READ_RULES = `Enter this respondent's answers. The pages above are one filled-in copy of the questionnaire, in order. The codebook lists every variable to enter.

Return JSON only: {"answers":{"<name>":{"v":<value>,"raw":"<what is marked or written>","conf":"high|medium|low","box":[page,x,y,w,h],"note":"<why unsure>"}}} with an entry for EVERY variable in the codebook.

- "single": v = the code of the option that is ticked, circled or crossed. If two or more options are marked, v = an array of all marked codes, conf "low". If an answer was crossed out and another marked, use the final intended answer, conf "medium", and say so in note.
- "multi": v = an array of the codes of every marked option ([] if none).
- "number": v = the number as written (digits only, no units or commas). If a digit is unclear, give your best reading, conf "low", and note e.g. "could be 1 or 7".
- "text": v = the words exactly as written; write [?] for a word you cannot read and set conf "low".
- "date": v = "YYYY-MM-DD". If the date is incomplete, give what is written as text and conf "low".
- Left blank: v = null (conf "high" if clearly blank).
- box: where the answer is marked or written on the page: page number (1-based) and x, y, w, h in 0–1000 units of that page image (x, y = top-left corner). Cover the answer area, with a little margin.
- conf "high" only when there is no reasonable doubt; "medium" for slight doubt; "low" for real doubt.
- raw: a few words describing the mark, e.g. "tick in box 2", "circled 4", "written: 23".`;

const CONF = new Set(["high", "medium", "low"]);

/** Turns one model answer into a cell, keeping only values that fit the variable's type. */
export function cleanCell(v: P2dVar, a: { v?: unknown; raw?: unknown; conf?: unknown; box?: unknown; note?: unknown } | undefined, pages: number): P2dCell {
  if (!a) return { v: null, conf: "low", note: "not read" };
  let conf = (CONF.has(String(a.conf)) ? a.conf : "low") as Conf;
  let val: P2dCell["v"] = null;
  const raw = a.v;
  const num = (x: unknown) => (typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" && Number.isFinite(Number(x.replace(/,/g, ""))) ? Number(x.replace(/,/g, "")) : NaN);
  if (raw === null || raw === undefined || raw === "") val = null;
  else if (v.type === "single") {
    if (Array.isArray(raw)) {
      const arr = raw.map(num).filter(Number.isFinite);
      val = arr.length === 1 ? arr[0] : arr;
      if (arr.length > 1) conf = "low";
    } else val = Number.isFinite(num(raw)) ? num(raw) : String(raw);
  } else if (v.type === "multi") {
    const arr = (Array.isArray(raw) ? raw : [raw]).map(num).filter(Number.isFinite);
    val = [...new Set(arr)].sort((x, y) => x - y);
  } else if (v.type === "number") val = Number.isFinite(num(raw)) ? num(raw) : String(raw);
  else val = String(raw).slice(0, 500);
  let box: Box | undefined;
  if (Array.isArray(a.box) && a.box.length === 5 && a.box.every((x) => Number.isFinite(Number(x)))) {
    const [p, x, y, w, h] = a.box.map(Number);
    const c = (n: number) => Math.min(1000, Math.max(0, Math.round(n)));
    if (p >= 1 && p <= pages && w > 0 && h > 0) box = { p: Math.round(p), x: c(x), y: c(y), w: Math.max(1, Math.min(1000 - c(x), Math.round(w))), h: Math.max(1, Math.min(1000 - c(y), Math.round(h))) };
  }
  const cell: P2dCell = { v: val, conf };
  if (typeof a.raw === "string" && a.raw.trim()) cell.raw = a.raw.trim().slice(0, 200);
  if (typeof a.note === "string" && a.note.trim() && conf !== "high") cell.note = a.note.trim().slice(0, 200);
  if (box) cell.box = box;
  return cell;
}

type ReadOut = { answers?: Record<string, { v?: unknown; raw?: unknown; conf?: unknown; box?: unknown; note?: unknown }> };

async function readOnce(codebook: P2dVar[], images: Block[], second = false) {
  const book = JSON.stringify(codebook.map((v) => ({ name: v.name, label: v.label, page: v.page, type: v.type, ...(v.options ? { options: v.options.map((o) => `${o.code}=${o.label}`) } : {}) })));
  const content: Block[] = [...images.flatMap((img, i) => [txt(`Page ${i + 1}:`), img]), txt(`Codebook:\n${book}\n\n${READ_RULES}${second ? "\n\nThis is an independent second reading for quality control: look at every mark afresh." : ""}`)];
  const maxTokens = Math.min(32000, 2000 + codebook.length * 90);
  return (await visionJson<ReadOut>(READ_SYSTEM, content, maxTokens)).answers ?? {};
}

const STALE_MS = 10 * 60_000;

/**
 * Claims one form for reading, so two readers (the background reader, a "Read" button, a second
 * browser) never read the same form. A claim older than 10 minutes is taken over (a reader died).
 */
async function claim(db: DB, projectId: string, sheetId?: string) {
  const now = new Date();
  const stale = new Date(now.getTime() - STALE_MS);
  const free = sql`(${p2dSheets.status} <> 'reading' or ${p2dSheets.readingAt} < ${stale})`;
  const [c] = sheetId
    ? await db.update(p2dSheets).set({ status: "reading", readingAt: now }).where(and(eq(p2dSheets.id, sheetId), eq(p2dSheets.projectId, projectId), free)).returning()
    : await db
        .update(p2dSheets)
        .set({ status: "reading", readingAt: now })
        .where(
          eq(
            p2dSheets.id,
            sql`(select s.id from p2d_sheets s where s.project_id = ${projectId} and (s.status = 'pending' or (s.status = 'reading' and s.reading_at < ${stale})) order by s.n limit 1 for update skip locked)`,
          ),
        )
        .returning();
  return c ? asSheet(c) : null;
}

/**
 * Reads the next waiting form (or the one asked for). Call repeatedly until `finished`. A form that
 * fails is marked so the rest carry on; it can be read again.
 */
export async function readNext(db: DB, ownerId: string, id: string, opts: { sheetId?: string } = {}) {
  const p = await mustOwn(db, ownerId, id);
  if (!p.codebookApproved) throw new P2dError("Approve the codebook first.");
  const todo = await claim(db, id, opts.sheetId);
  if (todo) {
    try {
      const images = await loadImages(db, todo.pageKeys);
      const first = await readOnce(p.codebook, images);
      const values: Record<string, P2dCell> = {};
      for (const v of p.codebook) values[v.name] = cleanCell(v, first[v.name], todo.pageKeys.length);
      if (p.doubleCheck) {
        const again = await readOnce(p.codebook, images, true);
        for (const v of p.codebook) values[v.name].second = cleanCell(v, again[v.name], todo.pageKeys.length).v;
      }
      await db.update(p2dSheets).set({ values, status: "done", error: null, readingAt: null }).where(eq(p2dSheets.id, todo.id));
      countUnit("data.page", todo.pageKeys.length * (p.doubleCheck ? 2 : 1));
    } catch (err) {
      // AI paused or allowance used up: put it back in the queue, untouched
      if ((err instanceof Error && err.message === AI_PAUSED) || err instanceof QuotaError) {
        await db.update(p2dSheets).set({ status: "pending", readingAt: null }).where(eq(p2dSheets.id, todo.id));
        throw err;
      }
      const msg = err instanceof P2dError ? err.message : "This form couldn't be read. Try it again.";
      await db.update(p2dSheets).set({ status: "failed", error: msg, readingAt: null }).where(eq(p2dSheets.id, todo.id));
    }
  }
  const after = await listSheets(db, id);
  const waiting = after.filter((s) => s.status === "pending").length;
  const reading = after.filter((s) => s.status === "reading").length;
  return {
    claimed: !!todo,
    done: after.filter((s) => s.status === "done").length,
    failed: after.filter((s) => s.status === "failed").length,
    reading,
    total: after.length,
    finished: (waiting === 0 && reading === 0) || !!opts.sheetId || (!todo && waiting === 0),
  };
}

const RUNNING = new Set<string>();

/**
 * Reads every waiting form of a project in the background, as the owner (their allowance is used).
 * One runner per project per server; started after each completed upload.
 */
export async function readQueue(db: DB, projectId: string, max = 500) {
  if (RUNNING.has(projectId)) return;
  RUNNING.add(projectId);
  try {
    const { users } = await import("@/db/schema");
    const { metered } = await import("./usage");
    const [p] = await db.select({ ownerId: p2dProjects.ownerId }).from(p2dProjects).where(eq(p2dProjects.id, projectId));
    if (!p) return;
    const [owner] = await db.select({ id: users.id, roles: users.roles }).from(users).where(eq(users.id, p.ownerId));
    if (!owner) return;
    for (let i = 0; i < max; i++) {
      const r = await metered(db, owner, "data", "data.read", () => readNext(db, owner.id, projectId));
      if (!r.claimed) break;
    }
  } catch (err) {
    if (!(err instanceof QuotaError) && !(err instanceof Error && err.message === AI_PAUSED)) console.error("p2d background read", projectId, err);
  } finally {
    RUNNING.delete(projectId);
  }
}

/** A person confirms or corrects one answer. */
export async function setCell(db: DB, ownerId: string, projectId: string, sheetId: string, name: string, value: P2dCell["v"] | undefined, opts: { confirm?: boolean } = {}) {
  const p = await mustOwn(db, ownerId, projectId);
  const v = p.codebook.find((x) => x.name === name);
  if (!v) throw new P2dError("That variable isn't in the codebook.");
  const [s] = await db.select().from(p2dSheets).where(and(eq(p2dSheets.id, sheetId), eq(p2dSheets.projectId, projectId)));
  if (!s) throw new P2dError("Form not found.");
  const values = { ...((s.values ?? {}) as Record<string, P2dCell>) };
  const old = values[name] ?? { v: null, conf: "low" as Conf };
  const cell: P2dCell = { ...old, ok: true };
  if (value !== undefined) {
    const clean = cleanCell(v, { v: value, conf: "high" }, 1).v;
    if (JSON.stringify(clean) !== JSON.stringify(old.v)) cell.edited = true;
    cell.v = clean;
  }
  if (!opts.confirm && value === undefined) delete cell.ok;
  values[name] = cell;
  await db.update(p2dSheets).set({ values }).where(eq(p2dSheets.id, sheetId));
  return cell;
}

// ───────── progress, export ─────────

export async function projectSummary(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const sheets = await listSheets(db, id);
  const flags = allFlags(p.codebook, sheets);
  const done = sheets.filter((s) => s.status === "done");
  const cells = done.length * p.codebook.length;
  const confirmed = done.reduce((n, s) => n + Object.values(s.values).filter((c) => c.ok).length, 0);
  const audit = auditOf(p.audit);
  return { project: p, sheets, flags, cells, confirmed, read: done.length, pending: sheets.filter((s) => s.status === "pending" || s.status === "reading").length, failed: sheets.filter((s) => s.status === "failed").length, audit, auditSummary: auditSummary(p.codebook, audit, sheets) };
}

const csvCell = (x: number | string | null) => (x === null ? "" : typeof x === "number" ? String(x) : /[",\n\r]/.test(x) || /^[=+\-@]/.test(x) ? `"${(/^[=+\-@]/.test(x) ? `'${x}` : x).replace(/"/g, '""')}"` : x);

/** The dataset as rows, with a form number first so every row can be traced to its paper. */
export async function dataset(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const sheets = (await listSheets(db, id)).filter((s) => s.status === "done");
  const cols = [{ name: "form_no", label: "Form number (upload order)", from: "", kind: "num" as const }, ...columns(p.codebook)];
  const rows = sheets.map((s) => [s.n, ...rowValues(p.codebook, s.values)]);
  return { project: p, cols, rows };
}

export async function csvBytes(db: DB, ownerId: string, id: string) {
  const { cols, rows } = await dataset(db, ownerId, id);
  const lines = [cols.map((c) => c.name).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  return new TextEncoder().encode("﻿" + lines.join("\r\n") + "\r\n");
}

export async function codebookCsv(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const lines = [["variable", "question", "page", "type", "codes", "range", "required", "asked_only_if"].join(",")];
  for (const v of p.codebook) {
    lines.push(
      [
        v.name,
        v.label,
        v.page,
        v.type,
        (v.options ?? []).map((o) => `${o.code}=${o.label}`).join("; "),
        v.min !== undefined || v.max !== undefined ? `${v.min ?? ""}–${v.max ?? ""}` : "",
        v.required ? "yes" : "",
        v.skip ? `${v.skip.var} in (${v.skip.values.join(", ")})` : "",
      ]
        .map((x) => csvCell(typeof x === "number" ? x : String(x)))
        .join(","),
    );
  }
  return new TextEncoder().encode("﻿" + lines.join("\r\n") + "\r\n");
}

/** A Stata, SPSS or Excel file with variable and value labels, built by the statistics engine. */
export async function labelledFile(db: DB, ownerId: string, id: string, fmt: "dta" | "sav" | "xlsx") {
  const { project, cols, rows } = await dataset(db, ownerId, id);
  const { engine, StatsError } = await import("./stats");
  try {
    const buf = await engine<ArrayBuffer>(`/build/${fmt}`, { title: project.title, columns: cols.map((c) => ({ name: c.name, label: c.label, kind: c.kind, labels: "labels" in c ? (c.labels ?? null) : null })), rows }, true);
    return { bytes: new Uint8Array(buf), title: project.title };
  } catch (err) {
    if (err instanceof StatsError) throw new P2dError(`${err.message} You can download the CSV meanwhile.`);
    throw err;
  }
}

/** Opens the dataset in the Statistics Assistant as a new session. */
export async function toStatistics(db: DB, ownerId: string, id: string) {
  const { bytes, title } = await labelledFile(db, ownerId, id, "dta");
  const { createSession } = await import("./stats");
  const name = `${safeName(title).slice(0, 60) || "paper_data"}.dta`;
  return createSession(db, ownerId, { name, size: bytes.byteLength, gz: gzipSync(bytes) });
}

// ───────── Claude with images ─────────

type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } };
const txt = (text: string): Block => ({ type: "text", text });

async function loadImages(db: DB, keys: string[]): Promise<Block[]> {
  const out: Block[] = [];
  for (const k of keys) {
    const f = await getAudio(db, k);
    if (!f) throw new P2dError("A page image is missing. Upload that form again.");
    out.push({ type: "image", source: { type: "base64", media_type: f.mimeType, data: Buffer.from(f.bytes).toString("base64") } });
  }
  return out;
}

async function vision(system: string, content: Block[], maxTokens: number): Promise<string> {
  guardAi();
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new P2dError("Reading forms isn't switched on yet.");
  const res = await fetch(`${process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: maxTokens, system, messages: [{ role: "user", content }] }),
    signal: AbortSignal.timeout(280_000),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => "");
    console.error("anthropic vision", res.status, err.slice(0, 300));
    if (isAccountProblem(res.status, err)) {
      await reportAiOutage(res.status, err);
      throw new P2dError(AI_PAUSED);
    }
    throw new P2dError("The form reader is busy right now. Try again in a moment.");
  }
  const data = (await res.json()) as { content: { type: string; text?: string }[]; model?: string; usage?: { input_tokens?: number; output_tokens?: number } };
  recordTokens(data.model ?? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5", data.usage?.input_tokens ?? 0, data.usage?.output_tokens ?? 0);
  return data.content.filter((c) => c.type === "text").map((c) => c.text).join("").trim();
}

async function visionJson<T>(system: string, content: Block[], maxTokens: number): Promise<T> {
  const first = parseJson<T>(await vision(`${system}\nReply with JSON only, no other text.`, content, maxTokens));
  if (first) return first;
  const again = parseJson<T>(await vision(`${system}\nReply with valid JSON only, no other text. Your last reply could not be read as JSON.`, content, maxTokens));
  if (!again) throw new P2dError("The form reader returned something unreadable. Try again.");
  return again;
}

// ───────── capturing forms on a phone, by the owner or a helper with a link ─────────

/** Where capturing stands: the next form number and which of its pages comes next. */
export async function captureState(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const [{ n, read }] = await db
    .select({ n: sql<number>`count(*)::int`, read: sql<number>`count(*) filter (where ${p2dSheets.status} = 'done')::int` })
    .from(p2dSheets)
    .where(eq(p2dSheets.projectId, id));
  return { title: p.title, approved: p.codebookApproved, perForm: p.pagesPerForm, forms: n, read, waiting: p.pendingKeys.length, nextForm: n + 1, nextPage: p.pendingKeys.length + 1 };
}

/** Takes back the last photo of a form that isn't complete yet. */
export async function undoLastPage(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const last = p.pendingKeys[p.pendingKeys.length - 1];
  if (!last) throw new P2dError("The last form is already complete. To redo it, remove it from the forms list and capture it again.");
  await db.update(p2dProjects).set({ pendingKeys: p.pendingKeys.slice(0, -1) }).where(eq(p2dProjects.id, id));
  await deleteAudio(db, last).catch(() => undefined);
}

/** Turns the helper link on (a new secret each time) or off. */
export async function setCaptureLink(db: DB, ownerId: string, id: string, on: boolean) {
  const p = await mustOwn(db, ownerId, id);
  if (on && !p.codebookApproved) throw new P2dError("Approve the codebook before sharing a capture link.");
  const token = on ? Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url") : null;
  await db.update(p2dProjects).set({ captureToken: token }).where(eq(p2dProjects.id, id));
  return token;
}

/** The project behind a helper link: only what the capture screen needs, never any answers. */
export async function projectByToken(db: DB, token: string) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
  const [p] = await db.select({ id: p2dProjects.id, ownerId: p2dProjects.ownerId, title: p2dProjects.title, approved: p2dProjects.codebookApproved }).from(p2dProjects).where(eq(p2dProjects.captureToken, token));
  return p ?? null;
}

// ───────── spot-check: confirm a few whole forms against the paper ─────────

export type AuditCheck = { ok: true } | { ok: false; was: P2dCell["v"]; now: P2dCell["v"] };
export type P2dAudit = { picked: string[]; checks: Record<string, Record<string, AuditCheck>>; startedAt: string; finishedAt?: string };

const auditOf = (a: unknown) => (a && typeof a === "object" && Array.isArray((a as P2dAudit).picked) ? (a as P2dAudit) : null);

/** Picks up to `n` read forms at random for the client to confirm answer by answer. */
export async function startAudit(db: DB, ownerId: string, id: string, n = 3) {
  const p = await mustOwn(db, ownerId, id);
  const done = (await listSheets(db, id)).filter((s) => s.status === "done");
  if (!done.length) throw new P2dError("Read some forms first.");
  const pool = [...done];
  const picked: string[] = [];
  const want = Math.min(Math.max(1, n), 10, pool.length);
  while (picked.length < want) {
    const i = crypto.getRandomValues(new Uint32Array(1))[0] % pool.length;
    picked.push(pool.splice(i, 1)[0].id);
  }
  // in form order, so the client works through the paper stack front to back
  picked.sort((a, b) => done.find((s) => s.id === a)!.n - done.find((s) => s.id === b)!.n);
  const audit: P2dAudit = { picked, checks: {}, startedAt: new Date().toISOString() };
  await db.update(p2dProjects).set({ audit }).where(eq(p2dProjects.id, p.id));
  return audit;
}

/** The client says an answer matches the paper, or gives the right one (which also corrects the data). */
export async function auditMark(db: DB, ownerId: string, id: string, sheetId: string, marks: { name: string; value?: P2dCell["v"] }[]) {
  const p = await mustOwn(db, ownerId, id);
  const audit = auditOf(p.audit);
  if (!audit || !audit.picked.includes(sheetId)) throw new P2dError("That form isn't part of the spot-check.");
  const [s] = await db.select().from(p2dSheets).where(and(eq(p2dSheets.id, sheetId), eq(p2dSheets.projectId, id)));
  if (!s) throw new P2dError("Form not found.");
  const values = (s.values ?? {}) as Record<string, P2dCell>;
  const checks = { ...(audit.checks[sheetId] ?? {}) };
  for (const m of marks) {
    const v = p.codebook.find((x) => x.name === m.name);
    if (!v) continue;
    if (m.value === undefined) {
      if (!checks[m.name] || checks[m.name].ok) checks[m.name] = { ok: true };
      await setCell(db, ownerId, id, sheetId, m.name, undefined, { confirm: true });
    } else {
      const was = (checks[m.name] && !checks[m.name].ok ? (checks[m.name] as { was: P2dCell["v"] }).was : values[m.name]?.v) ?? null;
      const cell = await setCell(db, ownerId, id, sheetId, m.name, m.value, { confirm: true });
      checks[m.name] = JSON.stringify(cell.v) === JSON.stringify(was) ? { ok: true } : { ok: false, was, now: cell.v };
    }
  }
  const next: P2dAudit = { ...audit, checks: { ...audit.checks, [sheetId]: checks } };
  const total = audit.picked.length * p.codebook.length;
  const checked = Object.values(next.checks).reduce((n, c) => n + Object.keys(c).length, 0);
  if (checked >= total && !next.finishedAt) next.finishedAt = new Date().toISOString();
  await db.update(p2dProjects).set({ audit: next }).where(eq(p2dProjects.id, id));
  return auditSummary(p.codebook, next, await listSheets(db, id));
}

export function auditSummary(codebook: P2dVar[], audit: P2dAudit | null, sheets: { id: string; n: number; status: string }[]) {
  if (!audit) return null;
  const total = audit.picked.length * codebook.length;
  let matched = 0;
  let wrong = 0;
  for (const c of Object.values(audit.checks)) for (const x of Object.values(c)) x.ok ? matched++ : wrong++;
  const read = sheets.filter((s) => s.status === "done").length;
  const forms = audit.picked.map((id) => sheets.find((s) => s.id === id)?.n).filter((n): n is number => n !== undefined);
  const pct = matched + wrong ? Math.round((matched / (matched + wrong)) * 1000) / 10 : null;
  return {
    forms,
    total,
    checked: matched + wrong,
    matched,
    wrong,
    pct,
    finished: !!audit.finishedAt,
    sentence:
      audit.finishedAt && pct !== null
        ? `As a quality check, ${forms.length} of the ${read} forms (form${forms.length === 1 ? "" : "s"} ${forms.join(", ")}) were chosen at random and every recorded answer (${matched + wrong} in all) was compared with the paper: ${matched} matched (${pct}%)${wrong ? ` and ${wrong} ${wrong === 1 ? "was" : "were"} corrected` : ""}.`
        : null,
  };
}

export async function auditCsv(db: DB, ownerId: string, id: string) {
  const p = await mustOwn(db, ownerId, id);
  const audit = auditOf(p.audit);
  if (!audit) throw new P2dError("No spot-check yet.");
  const sheets = await listSheets(db, id);
  const lines = [["form_no", "variable", "question", "result", "recorded", "corrected_to"].join(",")];
  for (const sid of audit.picked) {
    const s = sheets.find((x) => x.id === sid);
    if (!s) continue;
    for (const v of p.codebook) {
      const c = audit.checks[sid]?.[v.name];
      const fmt = (x: P2dCell["v"]) => (x === null || x === undefined ? "" : Array.isArray(x) ? x.join(" ") : String(x));
      lines.push([s.n, v.name, v.label, c ? (c.ok ? "matched" : "corrected") : "not checked", c && !c.ok ? fmt(c.was) : fmt(s.values[v.name]?.v ?? null), c && !c.ok ? fmt(c.now) : ""].map((x) => csvCell(typeof x === "number" ? x : String(x))).join(","));
    }
  }
  const sum = auditSummary(p.codebook, audit, sheets);
  if (sum?.sentence) lines.push("", csvCell(sum.sentence));
  return new TextEncoder().encode("﻿" + lines.join("\r\n") + "\r\n");
}
