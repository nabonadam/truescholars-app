/** Applies a verified Paystack transaction. Shared by the webhook and the redirect callback; idempotent. */

import { eq } from "drizzle-orm";
import type { DB } from "@/db";
import { paymentEvents } from "@/db/schema";
import type { VerifiedTransaction } from "@/lib/paystack";
import { fundMilestone } from "./escrow";
import { applyToolPayment } from "./toolPlans";
import { trackServerEvent } from "./heycatch";

export type ApplyResult = "funded" | "already-funded" | "recorded" | "not-successful" | "access-on" | "invalid";

export async function applyVerifiedTransaction(db: DB, tx: VerifiedTransaction): Promise<ApplyResult> {
  const meta = tx.metadata;
  const status = tx.status === "success" ? "success" : "failed";

  const [existing] = await db.select().from(paymentEvents).where(eq(paymentEvents.reference, tx.reference));
  if (existing) {
    await db.update(paymentEvents).set({ status, raw: tx }).where(eq(paymentEvents.reference, tx.reference));
  } else {
    await db.insert(paymentEvents).values({
      reference: tx.reference,
      userId: meta?.userId ?? null,
      purpose: meta?.purpose ?? "unknown",
      milestoneId: meta?.milestoneId ?? null,
      plan: meta?.plan ?? null,
      months: meta?.months ?? null,
      amountMinor: tx.amount,
      currency: tx.currency,
      status,
      raw: tx,
    });
  }

  if (status !== "success") return "not-successful";
  if (meta?.purpose === "milestone" && meta.milestoneId) {
    const funded = await fundMilestone(db, {
      milestoneId: meta.milestoneId,
      amountMinor: tx.amount,
      currency: tx.currency,
      reference: tx.reference,
    });
    if (funded === "funded" && meta.userId) await trackServerEvent(meta.userId, "order_funded", { amount: tx.amount / 100, currency: tx.currency });
    return funded;
  }
  if (meta?.purpose === "tool") {
    const r = await applyToolPayment(db, tx);
    // first time only ("applied"), and not an admin's token payment check
    if (r === "applied" && meta.userId && meta.check !== true) {
      await trackServerEvent(meta.userId, "subscription_started", { plan: meta.plan ?? null, months: meta.months ?? null, amount: tx.amount / 100, currency: tx.currency, list_price: meta.price ?? null, list_currency: meta.currency ?? null }, { set: { plan: meta.plan ?? undefined } });
    }
    return r === "invalid" ? "invalid" : "access-on";
  }
  return "recorded";
}
