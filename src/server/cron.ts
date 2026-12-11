/**
 * The hourly job: approves deliveries left unanswered past their window, and sends reminders.
 * Every reminder is recorded in cron_marks under a key, so running the job again never repeats one.
 */

import { and, eq, gt, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { authTokens, cronMarks, litReviews, p2dProjects, findProjects, listenDocs, milestones, orders, qualStudies, statAccess, statSessions, toolAccess, users } from "@/db/schema";
import { sendVerificationReminder } from "./authTokens";
import { formatMoney } from "@/lib/money";
import { notify } from "./notifications";
import { autoApproveDue } from "./orderRoom";
import { refreshUsdRate } from "./fx";
import { reviewReminders } from "./reviews";
import { retryWebhooks } from "./webhooks";
import { purgeIdDocuments } from "./vetting";
import { sweepLimits } from "./rateLimit";
import { moveToR2 } from "./qualStorage";
import { trialDays as statsTrialDays } from "./statsAccess";
import { TOOLS, toolTrialDays } from "./toolAccess";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const day = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });

/** Runs `send` only the first time `key` is seen. */
async function once(db: DB, key: string, send: () => Promise<unknown>) {
  const [fresh] = await db.insert(cronMarks).values({ key }).onConflictDoNothing().returning({ key: cronMarks.key });
  if (!fresh) return false;
  try {
    await send();
    return true;
  } catch (err) {
    await db.delete(cronMarks).where(eq(cronMarks.key, key)); // try again next hour
    throw err;
  }
}

async function adminIds(db: DB) {
  return (await db.select({ id: users.id }).from(users).where(sql`'ADMIN'::role = any(${users.roles})`)).map((u) => u.id);
}

const NAMES = { stats: "Statistics Assistant", qual: TOOLS.qual.name, lit: TOOLS.lit.name, data: TOOLS.data.name, find: TOOLS.find.name, listen: TOOLS.listen.name } as const;
const PATHS = { stats: "/tools/stats", qual: TOOLS.qual.path, lit: TOOLS.lit.path, data: TOOLS.data.path, find: TOOLS.find.path, listen: TOOLS.listen.path } as const;

/**
 * Trial and plan reminders, one email each, never repeated:
 * - the day before a free trial ends, and 3 days before a paid plan ends;
 * - on the day access ends ("ended"), and 3 days later if they still haven't paid ("still saved").
 * Ended and follow-up messages are grouped per person, so an all-tools plan sends one email, not three.
 */
async function accessReminders(db: DB, now: Date) {
  let sent = 0;
  const rows = [
    ...(await db.select({ userId: statAccess.userId, start: statAccess.trialStartedAt, until: statAccess.accessUntil }).from(statAccess)).map((r) => ({ ...r, tool: "stats" as const, trial: statsTrialDays() })),
    ...(await db.select({ userId: toolAccess.userId, start: toolAccess.trialStartedAt, until: toolAccess.accessUntil, tool: toolAccess.tool }).from(toolAccess)).map((r) => ({ ...r, tool: r.tool as "qual" | "lit" | "data" | "find" | "listen", trial: toolTrialDays() })),
  ];
  // anyone with access to a tool right now is a current customer: no win-back emails about other tools
  const active = new Set(rows.filter((r) => r.until && r.until > now).map((r) => r.userId));
  const later: Map<string, { userId: string; stage: "trial-ended" | "plan-ended" | "trial-followup" | "plan-followup"; at: Date; tools: (keyof typeof NAMES)[] }> = new Map();
  const queue = (userId: string, stage: "trial-ended" | "plan-ended" | "trial-followup" | "plan-followup", at: Date, tool: keyof typeof NAMES) => {
    const k = `${stage}:${userId}:${at.toISOString().slice(0, 10)}`;
    const g = later.get(k) ?? { userId, stage, at, tools: [] };
    if (!g.tools.includes(tool)) g.tools.push(tool);
    later.set(k, g);
  };
  for (const r of rows) {
    const trialEnd = new Date(r.start.getTime() + r.trial * DAY);
    const paid = r.until && r.until > trialEnd ? r.until : null;
    const name = NAMES[r.tool];
    if (!paid && trialEnd > now && trialEnd.getTime() - now.getTime() <= DAY) {
      if (await once(db, `trial:${r.tool}:${r.userId}:${r.start.toISOString()}`, () => notify(db, { userId: r.userId, kind: "TOOL_ACCESS", title: `Your ${name} free trial ends tomorrow`, body: "Your work and downloads are always kept. Choose a plan to keep using it.", link: `${PATHS[r.tool]}/upgrade`, cta: "Choose a plan" }))) sent++;
    }
    if (paid && paid > now && paid.getTime() - now.getTime() <= 3 * DAY) {
      if (await once(db, `renew:${r.tool}:${r.userId}:${paid.toISOString()}`, () => notify(db, { userId: r.userId, kind: "TOOL_ACCESS", title: `Your ${name} access ends ${day(paid)}`, body: "Renew to keep running analyses. Your work and downloads are always kept.", link: `${PATHS[r.tool]}/upgrade`, cta: "Renew now" }))) sent++;
    }
    if (active.has(r.userId)) continue;
    const end = paid ?? trialEnd;
    const since = now.getTime() - end.getTime();
    if (since < 0) continue;
    if (since < 2 * DAY) queue(r.userId, paid ? "plan-ended" : "trial-ended", end, r.tool);
    else if (since >= 3 * DAY && since < 6 * DAY) queue(r.userId, paid ? "plan-followup" : "trial-followup", end, r.tool);
  }
  const list = (t: string[]) => (t.length === 1 ? t[0] : t.length === 2 ? `${t[0]} and ${t[1]}` : `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}`);
  for (const [key, g] of later) {
    const order = ["stats", "qual", "lit", "data", "find", "listen"];
    g.tools.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const names = list(g.tools.map((t) => NAMES[t]));
    const link = `${PATHS[g.tools[0]]}/upgrade`; // each upgrade page also offers the all-tools plan
    const msg = {
      "trial-ended": { title: `Your free trial of ${names} has ended`, body: "Everything you made is still saved. Choose a plan to pick up where you left off: 3 months saves 10% and 12 months saves 25%.", cta: "Choose a plan" },
      "plan-ended": { title: `Your ${names} plan has ended`, body: "Your work and downloads are still saved. Renew to keep going where you left off.", cta: "Renew now" },
      "trial-followup": { title: `Your work in ${names} is still saved`, body: "Your projects, results and downloads are waiting for you. Choose a plan whenever you're ready to carry on.", cta: "Pick up where you left off" },
      "plan-followup": { title: `Your work in ${names} is still saved`, body: "Your projects, results and downloads are waiting for you. Renew whenever you're ready to carry on.", cta: "Renew now" },
    }[g.stage];
    if (await once(db, key, () => notify(db, { userId: g.userId, kind: "TOOL_ACCESS", ...msg, link }))) sent++;
  }
  return sent;
}

/**
 * Onboarding, for people who signed up in the last 14 days (never experts or admins), each email sent once:
 * - not confirmed a day after signing up: a fresh confirmation link;
 * - confirmed but no tool opened a day later: how to try a tool in two minutes on the sample data;
 * - a free trial started 6+ hours ago with nothing done in that tool: where to start, before the trial runs out.
 */
async function onboardingNudges(db: DB, now: Date) {
  let sent = 0;
  const since = new Date(now.getTime() - 14 * DAY);
  const fresh = (await db.select({ id: users.id, email: users.email, name: users.name, verified: users.emailVerified, roles: users.roles, createdAt: users.createdAt }).from(users).where(gt(users.createdAt, since))).filter(
    (u) => !u.roles.includes("ADMIN") && !u.roles.includes("EXPERT"),
  );
  if (!fresh.length) return 0;
  const ids = fresh.map((u) => u.id);
  const stats = await db.select({ userId: statAccess.userId, start: statAccess.trialStartedAt }).from(statAccess).where(inArray(statAccess.userId, ids));
  const tools = await db.select({ userId: toolAccess.userId, tool: toolAccess.tool, start: toolAccess.trialStartedAt }).from(toolAccess).where(inArray(toolAccess.userId, ids));
  const used = {
    stats: new Set((await db.select({ id: statSessions.ownerId }).from(statSessions).where(inArray(statSessions.ownerId, ids))).map((r) => r.id)),
    qual: new Set((await db.select({ id: qualStudies.ownerId }).from(qualStudies).where(inArray(qualStudies.ownerId, ids))).map((r) => r.id)),
    lit: new Set((await db.select({ id: litReviews.ownerId }).from(litReviews).where(inArray(litReviews.ownerId, ids))).map((r) => r.id)),
    data: new Set((await db.select({ id: p2dProjects.ownerId }).from(p2dProjects).where(inArray(p2dProjects.ownerId, ids))).map((r) => r.id)),
    find: new Set((await db.select({ id: findProjects.ownerId }).from(findProjects).where(inArray(findProjects.ownerId, ids))).map((r) => r.id)),
    listen: new Set((await db.select({ id: listenDocs.ownerId }).from(listenDocs).where(inArray(listenDocs.ownerId, ids))).map((r) => r.id)),
  };
  const opened = new Set([...stats.map((r) => r.userId), ...tools.map((r) => r.userId)]);
  for (const u of fresh) {
    if (!u.verified) {
      if (now.getTime() - u.createdAt.getTime() >= DAY && (await once(db, `nudge-verify:${u.id}`, () => sendVerificationReminder(db, u)))) sent++;
      continue;
    }
    if (!opened.has(u.id) && now.getTime() - (u.verified ?? u.createdAt).getTime() >= DAY) {
      if (
        await once(db, `nudge-start:${u.id}`, () =>
          notify(db, {
            userId: u.id,
            kind: "TOOL_ACCESS",
            title: "Try The True Scholars in 2 minutes, no data needed",
            body: "Open the Statistics Assistant, click “try our sample survey”, and ask in plain English, e.g. “compare income between urban and rural households”. You get the result, an APA table and the Stata code. Your free trial starts the first time you open a tool.",
            link: "/tools/stats",
            cta: "Try the sample survey",
          }),
        )
      )
        sent++;
    }
  }
  const idle = [
    ...stats.map((r) => ({ ...r, tool: "stats" as const })),
    ...tools.map((r) => ({ userId: r.userId, start: r.start, tool: r.tool as "qual" | "lit" | "data" | "find" | "listen" })),
  ];
  const hint = {
    stats: { body: "No data yet? Click “try our sample survey” and ask a question in plain English. Running a regression? The OLS analyst takes you through it step by step.", link: "/tools/stats", cta: "Open the Statistics Assistant" },
    qual: { body: "Upload an interview transcript (or try the sample) and see your codes and themes take shape, with every quote linked to its source.", link: PATHS.qual, cta: "Open the Qualitative tool" },
    lit: { body: "Type your research topic or question. It finds real, citable papers and helps you build your review from them.", link: PATHS.lit, cta: "Start a literature review" },
    data: { body: "Photograph your blank questionnaire first: it becomes a codebook you check. Then add photos of the filled-in forms and get a clean dataset, with every doubtful answer shown next to the paper.", link: PATHS.data, cta: "Start a project" },
    find: { body: "Type your research question and how many papers you need. It searches OpenAlex and PubMed, downloads the free PDFs, reads each one in full and tells you why it is relevant.", link: PATHS.find, cta: "Find papers" },
    listen: { body: "Upload any academic article and listen to it properly: no citations or page numbers read out, tables and figures described, and every section a tap away.", link: PATHS.listen, cta: "Listen to an article" },
  } as const;
  const verified = new Set(fresh.filter((u) => u.verified).map((u) => u.id));
  for (const r of idle) {
    const age = now.getTime() - r.start.getTime();
    if (!verified.has(r.userId) || used[r.tool].has(r.userId) || age < 6 * HOUR || age > DAY) continue;
    const h = hint[r.tool];
    if (await once(db, `nudge-idle:${r.tool}:${r.userId}`, () => notify(db, { userId: r.userId, kind: "TOOL_ACCESS", title: `Your ${NAMES[r.tool]} trial is running: here's where to start`, body: h.body, link: h.link, cta: h.cta }))) sent++;
  }
  return sent;
}

/** Tells the client a day before a delivery is approved for them automatically. */
async function autoApproveWarnings(db: DB, now: Date) {
  let sent = 0;
  const due = await db
    .select({ id: milestones.id, at: milestones.autoApproveAt, title: milestones.title, orderId: orders.id, orderTitle: orders.title, clientId: orders.clientId })
    .from(milestones)
    .innerJoin(orders, eq(orders.id, milestones.orderId))
    .where(and(eq(milestones.status, "DELIVERED"), isNotNull(milestones.autoApproveAt), gt(milestones.autoApproveAt, now), lte(milestones.autoApproveAt, new Date(now.getTime() + DAY))));
  for (const m of due) {
    if (await once(db, `autoapprove:${m.id}:${m.at!.toISOString()}`, () => notify(db, { userId: m.clientId, kind: "DELIVERED", title: `Please review the delivery for “${m.orderTitle}”`, body: `If you don't respond, it will be approved automatically on ${day(m.at!)} and the expert paid. Approve it, or ask for a revision.`, link: `/orders/${m.orderId}`, orderId: m.orderId }))) sent++;
  }
  return sent;
}

/** Literature retrieval: nudge unpaid clients, warn experts of deadlines, tell admins about stalled ones. */
async function retrievalReminders(db: DB, now: Date) {
  let sent = 0;
  const rows = await db
    .select({ id: litReviews.id, title: litReviews.title, ownerId: litReviews.ownerId, expertId: litReviews.expertUserId, orderId: litReviews.orderId, assignedAt: litReviews.assignedAt })
    .from(litReviews)
    .where(and(eq(litReviews.status, "RETRIEVAL"), isNotNull(litReviews.orderId)));
  if (!rows.length) return 0;
  const ms = await db.select({ orderId: milestones.orderId, status: milestones.status, dueAt: milestones.dueAt, amount: milestones.amountMinor }).from(milestones).where(inArray(milestones.orderId, rows.map((r) => r.orderId!)));
  const admins = await adminIds(db);
  for (const r of rows) {
    const m = ms.find((x) => x.orderId === r.orderId);
    if (!m) continue;
    const since = r.assignedAt ? now.getTime() - r.assignedAt.getTime() : 0;
    if (m.status === "PENDING_FUNDING") {
      if (since >= 2 * DAY && (await once(db, `unpaid:${r.orderId}`, () => notify(db, { userId: r.ownerId, kind: "LIT_REVIEW", title: `Your literature expert is waiting to start “${r.title}”`, body: `Pay ${formatMoney(m.amount)} so they can begin.`, link: `/orders/${r.orderId}`, orderId: r.orderId! })))) sent++;
      if (since >= 5 * DAY) {
        for (const a of admins) if (await once(db, `unpaid-admin:${r.orderId}:${a}`, () => notify(db, { userId: a, kind: "LIT_REQUEST", title: `Unpaid for 5 days: “${r.title}”`, body: "The client hasn't paid. Consider following up, or taking it back from the expert.", link: "/admin/retrieval" }))) sent++;
      }
      continue;
    }
    if ((m.status === "FUNDED" || m.status === "REVISION_REQUESTED") && m.dueAt && r.expertId) {
      const left = m.dueAt.getTime() - now.getTime();
      if (left > 0 && left <= DAY && (await once(db, `due:${r.orderId}:${m.dueAt.toISOString()}`, () => notify(db, { userId: r.expertId!, kind: "LIT_REVIEW", title: `Due tomorrow: literature for “${r.title}”`, body: "Finish the paper records and the search log, then submit the literature to the client.", link: `/tools/lit/${r.id}` })))) sent++;
      if (left <= -DAY) {
        for (const a of admins) if (await once(db, `overdue-admin:${r.orderId}:${m.dueAt.toISOString()}:${a}`, () => notify(db, { userId: a, kind: "LIT_REQUEST", title: `Overdue by a day: “${r.title}”`, body: "The literature retriever hasn't delivered. Check in with them.", link: "/admin/retrieval" }))) sent++;
      }
    }
  }
  return sent;
}

export async function runHourly(db: DB, now = new Date()) {
  const out: Record<string, unknown> = {};
  const jobs: [string, () => Promise<unknown>][] = [
    ["autoApprove", () => autoApproveDue(db, now)],
    ["autoApproveWarnings", () => autoApproveWarnings(db, now)],
    ["accessReminders", () => accessReminders(db, now)],
    ["onboarding", () => onboardingNudges(db, now)],
    ["retrievalReminders", () => retrievalReminders(db, now)],
    ["reviewReminders", () => reviewReminders(db, now)],
    ["webhooks", () => retryWebhooks(db, now)],
    ["purgeIdDocuments", () => purgeIdDocuments(db, now)],
    ["moveFilesToR2", () => moveToR2(db, 40)],
    ["exchangeRate", () => refreshUsdRate(db, now)],
    ["sweep", async () => {
      await sweepLimits(db, now);
      await db.delete(authTokens).where(lt(authTokens.expiresAt, new Date(now.getTime() - 7 * DAY)));
      return "ok";
    }],
  ];
  for (const [name, job] of jobs) {
    try {
      out[name] = await job();
    } catch (err) {
      console.error("cron job failed", name, err);
      out[name] = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return out;
}
