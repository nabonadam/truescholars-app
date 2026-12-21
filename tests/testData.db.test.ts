import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { expertAvailable, fundMilestone, releaseMilestone } from "@/server/escrow";
import { listOrdersForReview, removeTestOrder } from "@/server/testData";

it("removes a test order with its payments, fees and expert balance, and leaves other orders alone", async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  const db = d as unknown as DB;
  const [client] = await d.insert(schema.users).values({ email: "c@example.com", name: "Client" }).returning();
  const [expert] = await d.insert(schema.users).values({ email: "e@example.com", name: "Expert", roles: ["CLIENT", "EXPERT"] }).returning();
  const order = async (title: string) => {
    const [o] = await d.insert(schema.orders).values({ clientId: client.id, expertId: expert.id, title, totalMinor: 50_000, feeBps: 1500 }).returning();
    const [m] = await d.insert(schema.milestones).values({ orderId: o.id, position: 1, title: "All", amountMinor: 50_000 }).returning();
    await d.insert(schema.paymentEvents).values({ reference: `ref-${m.id}`, userId: client.id, purpose: "milestone", milestoneId: m.id, amountMinor: 50_000, currency: "GHS", status: "success" });
    await fundMilestone(db, { milestoneId: m.id, amountMinor: 50_000, currency: "GHS", reference: `ref-${m.id}` });
    await d.update(schema.milestones).set({ status: "DELIVERED" }).where(eq(schema.milestones.id, m.id));
    await releaseMilestone(db, { milestoneId: m.id, approvedBy: client.id });
    return o.id;
  };
  const test = await order("Test: qualitative coding");
  await order("Real order");
  expect(await expertAvailable(db, expert.id)).toBe(2 * 42_500);
  expect(await listOrdersForReview(db)).toHaveLength(2);

  const r = await removeTestOrder(db, test);
  expect(r.removed).toBe(true);
  expect(r.ledger).toBeGreaterThan(0);
  expect(r.payments).toBe(1);
  expect(await expertAvailable(db, expert.id)).toBe(42_500);
  const left = await listOrdersForReview(db);
  expect(left.map((o) => o.title)).toEqual(["Real order"]);
  const fees = (await d.select().from(schema.ledgerEntries)).filter((e) => e.account === "PLATFORM_FEES");
  expect(fees.reduce((s, e) => s + e.amountMinor, 0)).toBe(7_500);
});
