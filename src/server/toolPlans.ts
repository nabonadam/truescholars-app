/** Paying for the AI tools: Paystack checkout for a plan, then access switched on exactly once. */

import { and, eq, isNull } from "drizzle-orm";
import type { DB } from "@/db";
import { paymentEvents, users } from "@/db/schema";
import { DAYS_PER_MONTH, PLANS, TOOL_PATH, isMonths, isPlan, planPrice } from "@/lib/plans";
import type { VerifiedTransaction } from "@/lib/paystack";
import { notify } from "./notifications";
import { grantAccess } from "./statsAccess";
import { grantToolAccess } from "./toolAccess";
import { grantApiAccess } from "./apiAccess";

const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Switches on the access a successful plan payment bought. Safe to call from both the webhook and the
 * return page: only the first call that claims the payment applies it.
 */
export async function applyToolPayment(db: DB, tx: VerifiedTransaction): Promise<"applied" | "already" | "invalid"> {
  const m = tx.metadata;
  if (!m || !isPlan(m.plan) || !isMonths(m.months)) return "invalid";
  // the amount we asked Paystack to charge, recorded at checkout (a US$ price depends on that day's rate)
  const [asked] = await db.select({ amount: paymentEvents.amountMinor, purpose: paymentEvents.purpose }).from(paymentEvents).where(eq(paymentEvents.reference, tx.reference));
  // an admin's live payment check: a token amount for 1 day, only if checkout recorded it as a check
  const check = m.check === true;
  if (check && asked?.purpose !== "check") return "invalid";
  // otherwise never less than the cedi floor, even for a payment we have no checkout record of
  const expected = check ? asked!.amount : Math.max(asked?.purpose === "tool" ? asked.amount : 0, planPrice(m.plan, m.months, "GHS") * 100);
  if (tx.currency !== "GHS" || tx.amount < expected) {
    console.error("tool payment amount mismatch", tx.reference, tx.amount, expected, m.plan, m.months);
    return "invalid";
  }
  const [claimed] = await db
    .update(paymentEvents)
    .set({ appliedAt: new Date() })
    .where(and(eq(paymentEvents.reference, tx.reference), isNull(paymentEvents.appliedAt)))
    .returning({ userId: paymentEvents.userId });
  if (!claimed) return "already";
  const userId = m.userId ?? claimed.userId;
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId!));
  if (!u) return "invalid";
  const plan = PLANS[m.plan];
  const days = check ? 1 : m.months * DAYS_PER_MONTH;
  const note = `${check ? "Payment check" : "Paid online"} · ${tx.reference}`;
  let until = new Date(0);
  for (const t of plan.tools) {
    const r = t === "stats" ? await grantAccess(db, u.email, days, note, new Date(), { quiet: true }) : await grantToolAccess(db, t, u.email, days, note, new Date(), { quiet: true });
    if (r.until > until) until = r.until;
  }
  if (m.plan === "api") {
    const r = await grantApiAccess(db, userId!, days, note, new Date(), { quiet: true });
    if (r.until > until) until = r.until;
  }
  await notify(db, {
    userId: userId!,
    kind: "TOOL_ACCESS",
    title: `Payment received: ${plan.name} is on`,
    body: check ? `Live payment check passed: 1 day of access, until ${day(until)}.` : `${m.months === 1 ? "One month" : `${m.months} months`} of access, until ${day(until)}. Thank you!`,
    link: m.plan === "api" ? "/settings/api" : TOOL_PATH[plan.tools[0]],
  });
  return "applied";
}
