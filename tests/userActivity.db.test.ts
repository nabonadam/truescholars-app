import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { usedTools, userActivity } from "@/server/userActivity";

describe("admin users and activity", () => {
  it("shows plan state per tool and counts real use", async () => {
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: "./drizzle" });
    const db = d as unknown as DB;
    const now = new Date("2026-12-01T12:00:00Z");
    const [a] = await d.insert(schema.users).values({ email: "a@example.com", name: "Ama", emailVerified: now }).returning();
    const [b] = await d.insert(schema.users).values({ email: "b@example.com", name: "Ben" }).returning();
    await d.insert(schema.statAccess).values({ userId: a.id, trialStartedAt: new Date("2026-11-30T12:00:00Z") });
    await d.insert(schema.toolAccess).values({ userId: a.id, tool: "lit", trialStartedAt: new Date("2026-11-01T00:00:00Z"), accessUntil: new Date("2026-12-20T00:00:00Z") });
    const [ds] = await d.insert(schema.statDatasets).values({ ownerId: a.id, name: "d", fileName: "d.csv", size: 1, data: Buffer.from("x") }).returning();
    const [s] = await d.insert(schema.statSessions).values({ ownerId: a.id, datasetId: ds.id, title: "t", nObs: 1, nVars: 1, variables: [] }).returning();
    await d.insert(schema.statRuns).values([{ sessionId: s.id, input: "summ", mode: "STATA", status: "DONE" }, { sessionId: s.id, input: "reg", mode: "STATA", status: "DONE" }]);
    await d.insert(schema.paymentEvents).values({ reference: "p1", userId: a.id, purpose: "tool", amountMinor: 17_900, currency: "GHS", status: "success" });
    await d.insert(schema.paymentEvents).values({ reference: "c1", userId: a.id, purpose: "check", amountMinor: 200, currency: "GHS", status: "success" });

    const rows = await userActivity(db, { statsTrialDays: 2, toolTrialDays: 2, now });
    const ua = rows.find((r) => r.email === "a@example.com")!;
    const ub = rows.find((r) => r.email === "b@example.com")!;
    expect(ua.stats.state.kind).toBe("trial");
    expect(ua.stats.sessions).toBe(1);
    expect(ua.stats.runs).toBe(2);
    expect(ua.lit.state.kind).toBe("paid");
    expect(ua.qual.state.kind).toBe("none");
    expect(ua.paidMinor).toBe(17_900); // payment checks are not revenue
    expect(ua.verified).toBe(true);
    expect(usedTools(ua)).toBe(true);
    expect(ub.verified).toBe(false);
    expect(usedTools(ub)).toBe(false);
    expect(ub.lastActiveAt).toBeNull();
  });
});
