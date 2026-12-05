import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { allFlags, cellProblems, columns, rowValues, type P2dVar } from "@/lib/paperData";
import { addFormPage, addSheetPage, removeFormPage, buildCodebook, cleanCell, cleanCodebook, codebookCsv, createProject, csvBytes, dropPending, getProject, projectSummary, readNext, saveCodebook, setCell, setDoubleCheck } from "@/server/paperData";
import { metered } from "@/server/usage";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]);

let db: DB;
let owner: { id: string; roles: string[] };

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama", roles: ["CLIENT", "ADMIN"] }).returning();
  owner = { id: u.id, roles: u.roles };
  process.env.ANTHROPIC_API_KEY = "test";
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
});

const reply = (obj: unknown) => new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(obj) }], model: "claude-sonnet-5-5", usage: { input_tokens: 2000, output_tokens: 500 } }), { status: 200 });

const RAW_BOOK = {
  vars: [
    { name: "Serial No", label: "Questionnaire number", page: 1, type: "number", isId: true },
    { name: "q1_sex", label: "Sex", page: 1, type: "single", options: [{ code: 1, label: "Male" }, { code: 2, label: "Female" }], required: true },
    { name: "q2_age", label: "Age in completed years", page: 1, type: "number", min: 15, max: 99 },
    { name: "q3_work", label: "Do you work?", page: 2, type: "single", options: [{ label: "Yes" }, { label: "No" }] },
    { name: "q4_job", label: "What is your main job?", page: 2, type: "text", skip: { var: "q3_work", values: [1] } },
    { name: "q5_src", label: "Sources of news", page: 2, type: "multi", options: [{ code: 1, label: "Radio" }, { code: 2, label: "TV" }, { code: 3, label: "Phone" }] },
    { name: "heading", label: "Section B", page: 2, type: "weird" },
  ],
};

describe("Paper to Data", () => {
  it("cleans a proposed codebook into valid, unique names, codes and rules", () => {
    const vars = cleanCodebook(RAW_BOOK.vars, 2);
    expect(vars.map((v) => v.name)).toEqual(["serial_no", "q1_sex", "q2_age", "q3_work", "q4_job", "q5_src", "heading"]);
    expect(vars[3].options).toEqual([{ code: 1, label: "Yes" }, { code: 2, label: "No" }]); // unnumbered options get 1, 2 …
    expect(vars[4].skip).toEqual({ var: "q3_work", values: [1] });
    expect(vars[6].type).toBe("text");
    expect(vars[0].isId).toBe(true);
  });

  it("goes from blank form to a checked dataset", async () => {
    const id = await createProject(db, owner.id, "Household survey 2026");
    await addFormPage(db, owner.id, id, JPEG);
    await addFormPage(db, owner.id, id, JPEG);
    const calls: string[] = [];
    let reading = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as { messages: { content: { type: string; text?: string }[] }[] };
        const text = body.messages[0].content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
        expect(body.messages[0].content.filter((c) => c.type === "image").length).toBe(2);
        if (text.includes("Build the codebook")) {
          calls.push("codebook");
          return reply(RAW_BOOK);
        }
        calls.push("read");
        reading++;
        // form 1: clean; form 2: two boxes ticked, job written although skipped, age unsure; second reading disagrees on age
        const second = text.includes("independent second reading");
        if (reading <= 2)
          return reply({ answers: { serial_no: { v: 101, conf: "high" }, q1_sex: { v: 2, conf: "high", box: [1, 100, 200, 300, 40] }, q2_age: { v: "34", conf: "high" }, q3_work: { v: 1, conf: "high" }, q4_job: { v: "Trader", conf: "high" }, q5_src: { v: [3, 1], conf: "high" }, heading: { v: null, conf: "high" } } });
        return reply({ answers: { serial_no: { v: 101, conf: "high" }, q1_sex: { v: [1, 2], conf: "high" }, q2_age: { v: second ? 71 : 17, conf: "medium", note: "could be 17 or 71" }, q3_work: { v: 2, conf: "high" }, q4_job: { v: "Farmer", conf: "high" }, q5_src: { v: [], conf: "high" }, heading: { v: null, conf: "high" } } });
      }),
    );
    await metered(db, owner, "data", "data.codebook", () => buildCodebook(db, owner.id, id));
    let p = (await getProject(db, owner.id, id))!;
    expect(p.codebook).toHaveLength(7);
    expect(p.pagesPerForm).toBe(2);
    // the client removes the heading and approves
    await expect(addSheetPage(db, owner.id, id, JPEG)).rejects.toThrow(/Approve the codebook/);
    await saveCodebook(db, owner.id, id, p.codebook.filter((v) => v.name !== "heading"), { approve: true });
    p = (await getProject(db, owner.id, id))!;
    expect(p.codebookApproved).toBe(true);
    // the codes can't change once approved
    const changed = p.codebook.map((v) => (v.name === "q1_sex" ? { ...v, options: [{ code: 0, label: "Male" }, { code: 1, label: "Female" }] } : v));
    await expect(saveCodebook(db, owner.id, id, changed)).rejects.toThrow(/approved/);

    await setDoubleCheck(db, owner.id, id, true);
    // 5 pages: two full forms and one page waiting
    for (let i = 0; i < 5; i++) await addSheetPage(db, owner.id, id, JPEG);
    let s = await projectSummary(db, owner.id, id);
    expect(s.sheets.map((x) => x.n)).toEqual([1, 2]);
    expect(s.project.pendingKeys).toHaveLength(1);
    expect(await dropPending(db, owner.id, id)).toBe(1);

    let r = await metered(db, owner, "data", "data.read", () => readNext(db, owner.id, id));
    expect(r.finished).toBe(false);
    r = await metered(db, owner, "data", "data.read", () => readNext(db, owner.id, id));
    expect(r).toMatchObject({ done: 2, total: 2, finished: true });
    const usage = await d_usage();
    expect(usage).toBe(8); // 2 forms × 2 pages × 2 readings

    s = await projectSummary(db, owner.id, id);
    const f2 = s.flags.filter((f) => f.n === 2).map((f) => `${f.var}: ${f.reason}`);
    expect(s.flags.filter((f) => f.n === 1)).toEqual([]);
    expect(f2.some((x) => x.startsWith("q1_sex: 2 boxes marked"))).toBe(true);
    expect(f2.some((x) => x.startsWith("q2_age: 17 is outside"))).toBe(false); // 17 is within 15–99
    expect(f2.some((x) => x.startsWith("q2_age: the two readings differ (17 vs 71)"))).toBe(true);
    expect(f2.some((x) => x.startsWith("q4_job: answered, but should have been skipped"))).toBe(true);
    expect(f2.some((x) => x.startsWith("serial_no: the same ID (101) is on form 1"))).toBe(true);

    // a person corrects the ticked boxes and the age; the soft doubt clears, the skip problem stays until fixed
    const sheet2 = s.sheets.find((x) => x.n === 2)!;
    await setCell(db, owner.id, id, sheet2.id, "q1_sex", 1, { confirm: true });
    await setCell(db, owner.id, id, sheet2.id, "q2_age", 71, { confirm: true });
    await setCell(db, owner.id, id, sheet2.id, "q4_job", undefined, { confirm: true });
    s = await projectSummary(db, owner.id, id);
    const left = s.flags.filter((f) => f.n === 2).map((f) => f.var);
    expect(left).toContain("q4_job");
    expect(left).not.toContain("q1_sex");
    expect(left).not.toContain("q2_age");
    await setCell(db, owner.id, id, sheet2.id, "q4_job", null, { confirm: true });
    await setCell(db, owner.id, id, sheet2.id, "serial_no", 102, { confirm: true });
    s = await projectSummary(db, owner.id, id);
    expect(s.flags.filter((f) => f.n === 2)).toEqual([]);

    const csv = new TextDecoder().decode(await csvBytes(db, owner.id, id)).replace(/^﻿/, "").trim().split("\r\n");
    expect(csv[0]).toBe("form_no,serial_no,q1_sex,q2_age,q3_work,q4_job,q5_src_1,q5_src_2,q5_src_3");
    expect(csv[1]).toBe("1,101,2,34,1,Trader,1,0,1");
    expect(csv[2]).toBe("2,102,1,71,2,,,,"); // nothing ticked = missing, not "no"
    const book = new TextDecoder().decode(await codebookCsv(db, owner.id, id));
    expect(book).toContain("q4_job,What is your main job?,2,text,,,,q3_work in (1)");
    expect(calls.filter((c) => c === "codebook")).toHaveLength(1);
  });

  async function d_usage() {
    const rows = await db.select().from(schema.aiUsage);
    return rows.reduce((n, r) => n + Number((r.units as Record<string, number>)["data.page"] ?? 0), 0);
  }

  it("removes a page of the blank form, with its questions, and later questions move up", async () => {
    const id = await createProject(db, owner.id, "With an interview guide");
    for (let i = 0; i < 3; i++) await addFormPage(db, owner.id, id, JPEG);
    let p = (await getProject(db, owner.id, id))!;
    await saveCodebook(db, owner.id, id, [
      { name: "q1", label: "Q1", page: 1, type: "number" },
      { name: "g1", label: "Guide", page: 2, type: "text" },
      { name: "q2", label: "Q2", page: 3, type: "number" },
    ], { pagesPerForm: 3 });
    const r = await removeFormPage(db, owner.id, id, p.formKeys[1]);
    expect(r).toEqual({ pages: 2, removed: 1 });
    p = (await getProject(db, owner.id, id))!;
    expect(p.codebook.map((v) => `${v.name}:${v.page}`)).toEqual(["q1:1", "q2:2"]);
    expect(p.pagesPerForm).toBe(2);
  });

  it("keeps values that fit the question and flags the rest", () => {
    const v: P2dVar = { name: "q1", label: "Q1", page: 1, type: "single", options: [{ code: 1, label: "A" }, { code: 2, label: "B" }] };
    expect(cleanCell(v, { v: "2", conf: "high", box: [1, 10, 20, 2000, 30] }, 1)).toEqual({ v: 2, conf: "high", box: { p: 1, x: 10, y: 20, w: 990, h: 30 } });
    expect(cleanCell(v, { v: [1, 2], conf: "high" }, 1)).toMatchObject({ v: [1, 2], conf: "low" });
    expect(cleanCell(v, undefined, 1)).toMatchObject({ v: null, conf: "low" });
    const byName = new Map([[v.name, v]]);
    expect(cellProblems(v, { v: 3, conf: "high" }, {}, byName)[0].reason).toMatch(/isn't one of the answer codes/);
    expect(cellProblems({ ...v, required: true }, { v: null, conf: "high" }, {}, byName)[0].reason).toMatch(/left blank/);
    const multi: P2dVar = { name: "m", label: "M", page: 1, type: "multi", options: [{ code: 1, label: "x" }, { code: 2, label: "y" }] };
    expect(columns([multi]).map((c) => c.name)).toEqual(["m_1", "m_2"]);
    expect(rowValues([multi], { m: { v: [2], conf: "high" } })).toEqual([0, 1]);
    expect(allFlags([v], [{ id: "a", n: 1, status: "pending", values: {} }])).toEqual([]);
  });
});
