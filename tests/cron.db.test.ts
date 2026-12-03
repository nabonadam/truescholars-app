import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { runHourly } from "@/server/cron";
import { createReview } from "@/server/lit";
import { assignRetriever, requestRetrieval } from "@/server/litRetrieval";
import { toolAccessFor } from "@/server/toolAccess";
import { approveApplication, submitApplication } from "@/server/vetting";

let db: DB;
let client: { id: string; roles: string[] }, expert: string, admin: string;
const H = 3_600_000;
const titles = async (userId: string) => (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))).map((n) => n.title);

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  const [c] = await d.insert(schema.users).values({ email: "c@example.com", name: "Client" }).returning();
  const [e] = await d.insert(schema.users).values({ email: "e@example.com", name: "Expert" }).returning();
  const [a] = await d.insert(schema.users).values({ email: "a@example.com", name: "Admin", roles: ["CLIENT", "ADMIN"] }).returning();
  client = { id: c.id, roles: c.roles };
  expert = e.id;
  admin = a.id;
  const app = await submitApplication(db, expert, { qualification: "PhD", fields: ["Sociology"], experienceYears: 5, pitch: "p".repeat(90), cvUrl: "https://x.org/cv", sampleUrl: "https://x.org/s", idFile: new File([new Uint8Array(10)], "id.jpg"), litRetriever: true });
  await approveApplication(db, { applicationId: app.id });
});

describe("the hourly job", () => {
  it("warns the day before a free trial ends, once", async () => {
    const start = new Date();
    await toolAccessFor(db, "lit", client, start);
    await runHourly(db, new Date(start.getTime() + 12 * H)); // 36 h left: too early
    expect(await titles(client.id)).toEqual([]);
    await runHourly(db, new Date(start.getTime() + 30 * H)); // 18 h left
    await runHourly(db, new Date(start.getTime() + 31 * H));
    expect(await titles(client.id)).toEqual(["Your Literature Review free trial ends tomorrow"]);
  });

  it("says a trial has ended, follows up 3 days later, and never repeats", async () => {
    const start = new Date();
    await toolAccessFor(db, "lit", client, start);
    const trialEnd = start.getTime() + 48 * H;
    await runHourly(db, new Date(trialEnd + 2 * H));
    await runHourly(db, new Date(trialEnd + 5 * H));
    expect(await titles(client.id)).toContain("Your free trial of Literature Review has ended");
    await runHourly(db, new Date(trialEnd + 80 * H));
    await runHourly(db, new Date(trialEnd + 90 * H));
    const t = await titles(client.id);
    expect(t.filter((x) => x === "Your work in Literature Review is still saved")).toHaveLength(1);
    expect(t.filter((x) => x === "Your free trial of Literature Review has ended")).toHaveLength(1);
    await runHourly(db, new Date(trialEnd + 200 * H)); // long after: nothing more
    expect(await titles(client.id)).toHaveLength(t.length);
  });

  it("groups an all-tools plan ending into one message, and skips anyone who renewed", async () => {
    const start = new Date(Date.now() - 30 * 24 * H);
    const end = new Date(Date.now() - 3 * H);
    for (const tool of ["lit", "qual"] as const) await db.insert(schema.toolAccess).values({ userId: client.id, tool, trialStartedAt: start, accessUntil: end });
    await db.insert(schema.statAccess).values({ userId: client.id, trialStartedAt: start, accessUntil: end });
    await runHourly(db);
    const ended = (await titles(client.id)).filter((x) => x.endsWith("plan has ended"));
    expect(ended).toEqual(["Your Statistics Assistant, Qualitative Studio and Literature Review plan has ended"]);

    // the expert's plan ended too, but they renewed one tool: no win-back
    await db.insert(schema.toolAccess).values({ userId: expert, tool: "lit", trialStartedAt: start, accessUntil: end });
    await db.insert(schema.toolAccess).values({ userId: expert, tool: "qual", trialStartedAt: start, accessUntil: new Date(Date.now() + 20 * 24 * H) });
    await runHourly(db);
    expect((await titles(expert)).filter((x) => x.includes("has ended"))).toEqual([]);
  });

  it("nudges an unpaid client after 2 days, tells admins after 5, and warns the expert of the deadline", async () => {
    const id = await createReview(db, client.id, { title: "Rainfall", researchQuestion: "How do farmers adapt to rainfall variability?" });
    await requestRetrieval(db, client.id, id, { brief: {}, days: 3 });
    const order = await assignRetriever(db, id, { expertUserId: expert, priceMinor: 20_000, days: 3 });
    const before = (await titles(client.id)).length;
    const now = Date.now();
    await runHourly(db, new Date(now + 49 * H));
    expect((await titles(client.id)).slice(before)).toEqual(["Your literature expert is waiting to start “Rainfall”"]);
    await runHourly(db, new Date(now + 121 * H));
    expect(await titles(admin)).toContain("Unpaid for 5 days: “Rainfall”");
    expect((await titles(client.id)).slice(before)).toHaveLength(1); // not repeated

    // paid: due date 3 days out, so the expert hears 2+ days later
    await db.update(schema.milestones).set({ status: "FUNDED", dueAt: new Date(now + 72 * H) }).where(eq(schema.milestones.orderId, order.id));
    await runHourly(db, new Date(now + 60 * H));
    expect(await titles(expert)).toContain("Due tomorrow: literature for “Rainfall”");
  });

  it("onboards new sign-ups once each: confirm, try a tool, use the trial", async () => {
    const t0 = new Date();
    const [u] = await db.insert(schema.users).values({ email: "new@example.com", name: "Ama Mensah", createdAt: t0 }).returning();
    // not confirmed: a fresh confirmation link a day later (email only), once
    await runHourly(db, new Date(t0.getTime() + 2 * H));
    let marks = (await db.select().from(schema.cronMarks)).map((m) => m.key);
    expect(marks).not.toContain(`nudge-verify:${u.id}`);
    await runHourly(db, new Date(t0.getTime() + 25 * H));
    await runHourly(db, new Date(t0.getTime() + 26 * H));
    marks = (await db.select().from(schema.cronMarks)).map((m) => m.key);
    expect(marks.filter((k) => k === `nudge-verify:${u.id}`)).toHaveLength(1);
    // confirmed, no tool opened a day later: how to start
    await db.update(schema.users).set({ emailVerified: new Date(t0.getTime() + 26 * H) }).where(eq(schema.users.id, u.id));
    await runHourly(db, new Date(t0.getTime() + 51 * H));
    await runHourly(db, new Date(t0.getTime() + 52 * H));
    expect(await titles(u.id)).toEqual(["Try The True Scholars in 2 minutes, no data needed"]);
    // a trial started with nothing done 6 hours later: where to start, once
    const start = new Date(t0.getTime() + 60 * H);
    await toolAccessFor(db, "lit", { id: u.id, roles: u.roles }, start);
    await runHourly(db, new Date(start.getTime() + 2 * H));
    await runHourly(db, new Date(start.getTime() + 8 * H));
    await runHourly(db, new Date(start.getTime() + 9 * H));
    expect((await titles(u.id)).filter((x) => x.startsWith("Your Literature Review trial is running"))).toHaveLength(1);
  });

  it("leaves experts, admins and older accounts alone", async () => {
    const old = new Date(Date.now() - 20 * 24 * H);
    const [o] = await db.insert(schema.users).values({ email: "old@example.com", createdAt: old, emailVerified: old }).returning();
    await runHourly(db, new Date());
    expect(await titles(o.id)).toEqual([]);
    expect(await titles(admin)).not.toContain("Try The True Scholars in 2 minutes, no data needed");
  });
});