/**
 * Removing test orders: an order and every record of money tied to it (its milestones' payments and
 * the ledger movements they started), so test money no longer shows in the admin figures.
 */

import { desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { DB } from "@/db";
import { ledgerEntries, milestones, orders, paymentEvents, users } from "@/db/schema";

export async function listOrdersForReview(db: DB) {
  const client = alias(users, "client");
  const expert = alias(users, "expert");
  const rows = await db
    .select({ id: orders.id, title: orders.title, status: orders.status, createdAt: orders.createdAt, client: client.name, clientEmail: client.email, expert: expert.name, expertEmail: expert.email })
    .from(orders)
    .leftJoin(client, eq(client.id, orders.clientId))
    .leftJoin(expert, eq(expert.id, orders.expertId))
    .orderBy(desc(orders.createdAt));
  const out = [];
  for (const r of rows) {
    const ms = await db.select({ id: milestones.id, amount: milestones.amountMinor }).from(milestones).where(eq(milestones.orderId, r.id));
    out.push({ ...r, milestones: ms.length, amountMinor: ms.reduce((s, m) => s + Number(m.amount ?? 0), 0) });
  }
  return out;
}

export async function removeTestOrder(db: DB, orderId: string) {
  const ms = (await db.select({ id: milestones.id }).from(milestones).where(eq(milestones.orderId, orderId))).map((m) => m.id);
  let ledger = 0;
  let payments = 0;
  if (ms.length) {
    const tx = [...new Set((await db.select({ t: ledgerEntries.transactionId }).from(ledgerEntries).where(inArray(ledgerEntries.milestoneId, ms))).map((r) => r.t))];
    if (tx.length) ledger = (await db.delete(ledgerEntries).where(inArray(ledgerEntries.transactionId, tx)).returning({ id: ledgerEntries.id })).length;
    payments = (await db.delete(paymentEvents).where(inArray(paymentEvents.milestoneId, ms)).returning({ id: paymentEvents.id })).length;
  }
  const gone = await db.delete(orders).where(eq(orders.id, orderId)).returning({ id: orders.id }); // milestones, deliveries, reviews, threads and disputes go with it
  return { removed: gone.length === 1, ledger, payments };
}
