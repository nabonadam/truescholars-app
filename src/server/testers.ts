/**
 * Tester sign-ups: people apply on /testers to try a tool free for a week. An admin approves them;
 * access is switched on at once if they have an account, or the moment they create one with the
 * same email.
 */

import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db";
import { testerSignups, users } from "@/db/schema";
import { renderEmail, sendEmail } from "@/lib/mailer";
import { appUrl } from "./authTokens";
import { notify } from "./notifications";
import { TOOLS, type Tool, grantToolAccess } from "./toolAccess";

export class TesterError extends Error {}

export const LEVELS = ["Undergraduate", "Master's", "PhD", "Lecturer or researcher", "Other"] as const;
export const STAGES = ["Just starting", "Searching for papers", "Reading and making notes", "Writing the review", "Revising after feedback"] as const;
export const TESTER_DAYS = 7;

/** The tools a tester of each tool gets: Literature Review testers can also find papers with Literature Retrieval. */
const BUNDLE: Partial<Record<Tool, Tool[]>> = { lit: ["lit", "find"] };
const toolsFor = (t: Tool) => BUNDLE[t] ?? [t];

const schema = z.object({
  tool: z.enum(["lit", "qual", "data", "find"]).default("lit"),
  name: z.string().trim().min(2, "Please enter your full name").max(120),
  email: z.string().trim().toLowerCase().email("Please enter a valid email").max(200),
  phone: z.string().trim().max(40).optional(),
  institution: z.string().trim().max(200).optional(),
  level: z.enum(LEVELS, { message: "Please choose your level" }),
  topic: z.string().trim().min(10, "Tell us your research topic in a sentence").max(1000),
  stage: z.enum(STAGES, { message: "Please choose where you are in your review" }),
  heardFrom: z.string().trim().max(200).optional(),
});

export type TesterInput = z.input<typeof schema>;

/** Saves a sign-up (a second one with the same email updates the first) and tells the admins. */
export async function signUpTester(db: DB, raw: Record<string, unknown>) {
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v === "" ? undefined : v])));
  if (!parsed.success) throw new TesterError(parsed.error.issues[0]?.message ?? "Please check the form.");
  const d = parsed.data;
  const [existing] = await db.select().from(testerSignups).where(and(eq(testerSignups.tool, d.tool), eq(testerSignups.email, d.email)));
  if (existing) {
    // keep the decision already made; only refresh the details
    await db.update(testerSignups).set({ name: d.name, phone: d.phone ?? null, institution: d.institution ?? null, level: d.level, topic: d.topic, stage: d.stage, heardFrom: d.heardFrom ?? null }).where(eq(testerSignups.id, existing.id));
    return { again: true };
  }
  await db.insert(testerSignups).values({ tool: d.tool, name: d.name, email: d.email, phone: d.phone, institution: d.institution, level: d.level, topic: d.topic, stage: d.stage, heardFrom: d.heardFrom });
  const emails = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(emails.length ? or(sql`'ADMIN'::role = any(${users.roles})`, inArray(sql`lower(${users.email})`, emails)) : sql`'ADMIN'::role = any(${users.roles})`);
  for (const a of admins)
    await notify(db, { userId: a.id, kind: "TOOL_ACCESS", title: "New tester sign-up", body: `${d.name} (${d.level}): ${d.topic.slice(0, 140)}`, link: "/admin/testers", cta: "Review sign-ups" }).catch(() => undefined);
  return { again: false };
}

export async function listTesters(db: DB, tool?: Tool) {
  return db
    .select({ s: testerSignups, hasAccount: sql<boolean>`exists (select 1 from ${users} u where u.email = ${testerSignups.email})` })
    .from(testerSignups)
    .where(tool ? eq(testerSignups.tool, tool) : undefined)
    .orderBy(desc(testerSignups.createdAt));
}

const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Approves a tester: switches access on now if they have an account, otherwise invites them to create one. */
export async function approveTester(db: DB, id: string, days = TESTER_DAYS) {
  const [s] = await db.select().from(testerSignups).where(eq(testerSignups.id, id));
  if (!s) throw new TesterError("Sign-up not found.");
  if (!(days >= 1 && days <= 90)) throw new TesterError("Choose between 1 and 90 days.");
  const tool = s.tool as Tool;
  const first = s.name.split(/\s+/)[0];
  await db.update(testerSignups).set({ status: "approved", days, approvedAt: new Date() }).where(eq(testerSignups.id, id));
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, s.email));
  if (u) {
    let r = { until: new Date() };
    for (const t of toolsFor(tool)) r = await grantToolAccess(db, t, s.email, days, `Tester (${days} days)`, new Date(), { quiet: true });
    await db.update(testerSignups).set({ userId: u.id }).where(eq(testerSignups.id, id));
    await sendEmail({
      to: s.email,
      subject: `You're in: test ${TOOLS[tool].name} free`,
      html: renderEmail({ title: `${first}, your tester access is on`, body: `You can use ${TOOLS[tool].name} free until ${fmt(r.until)}. Bring your papers, or find them with our Literature Retrieval tool, then find the themes across them and check the passages each point comes from. Then reply to this email and tell us what helped and where you got stuck.`, ctaLabel: `Open ${TOOLS[tool].name}`, ctaUrl: `${appUrl()}${TOOLS[tool].path}` }),
    });
    return { switchedOn: true, until: r.until };
  }
  await sendEmail({
    to: s.email,
    subject: `You're in: test ${TOOLS[tool].name} free`,
    html: renderEmail({ title: `${first}, you're one of our testers`, body: `Create your free account with this email address (${s.email}) and your ${days} days of ${TOOLS[tool].name} start straight away. No card needed. When you've tried it, reply to this email and tell us what helped and where you got stuck.`, ctaLabel: "Create my account", ctaUrl: `${appUrl()}/sign-up?next=${encodeURIComponent(TOOLS[tool].path)}` }),
  });
  return { switchedOn: false };
}

export async function declineTester(db: DB, id: string) {
  await db.update(testerSignups).set({ status: "declined" }).where(eq(testerSignups.id, id));
}

/** When an account is created, switches on any tester access approved for its email. */
export async function claimTesterAccess(db: DB, userId: string, email: string | null | undefined) {
  if (!email) return;
  const rows = await db.select().from(testerSignups).where(and(eq(testerSignups.email, email.toLowerCase()), eq(testerSignups.status, "approved"), isNull(testerSignups.userId)));
  for (const s of rows) {
    for (const t of toolsFor(s.tool as Tool)) await grantToolAccess(db, t, s.email, s.days ?? TESTER_DAYS, `Tester (${s.days ?? TESTER_DAYS} days)`, new Date());
    await db.update(testerSignups).set({ userId }).where(eq(testerSignups.id, s.id));
  }
}

export function testersCsv(rows: { s: typeof testerSignups.$inferSelect }[]) {
  const cell = (v: unknown) => {
    const t = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
    return /[",\n\r]/.test(safe) || safe !== t ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const cols = ["date", "name", "email", "phone", "institution", "level", "topic", "stage", "heard_from", "status"] as const;
  const lines = [cols.join(",")];
  for (const { s } of rows) lines.push([s.createdAt, s.name, s.email, s.phone, s.institution, s.level, s.topic, s.stage, s.heardFrom, s.status].map(cell).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}
