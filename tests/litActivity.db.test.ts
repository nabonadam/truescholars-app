import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { litActivity, recordLitExport } from "@/server/litActivity";

describe("literature review activity", () => {
  it("places each review at the furthest stage reached, counts downloads, and leaves out admins", async () => {
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: "./drizzle" });
    const db = d as unknown as DB;
    const [u] = await d.insert(schema.users).values({ email: "ama@example.com", name: "Ama" }).returning();
    const [a] = await d.insert(schema.users).values({ email: "admin@example.com", roles: ["CLIENT", "ADMIN"] }).returning();
    const [r1] = await d.insert(schema.litReviews).values({ ownerId: u.id, title: "t", brief: { purpose: "Thesis chapter", discipline: "sociology" } }).returning();
    const [r2] = await d.insert(schema.litReviews).values({ ownerId: u.id, title: "t2" }).returning();
    await d.insert(schema.litReviews).values({ ownerId: a.id, title: "admin test" });
    await d.insert(schema.litPapers).values([
      { reviewId: r1.id, n: 1, cardStatus: "done" },
      { reviewId: r1.id, n: 2, cardStatus: "failed" },
    ]);
    await d.insert(schema.litAnalyses).values({ reviewId: r1.id, state: { synthesis: { themes: [{}, {}] }, outline: [{}, {}, {}], sections: { s1: [{}] } } });
    await recordLitExport(db, r1.id, "docx");
    await recordLitExport(db, r1.id, "docx");
    const act = await litActivity(db);
    expect(act.total).toBe(2);
    const one = act.rows.find((r) => r.id === r1.id)!;
    expect(one).toMatchObject({ stage: "Downloaded", papers: 2, read: 1, readFailed: 1, themes: 2, outline: 3, written: 1, downloads: 2, purpose: "Thesis chapter" });
    expect(act.rows.find((r) => r.id === r2.id)!.stage).toBe("Set up");
    expect(act.funnel.find((f) => f.stage === "Papers read")!.n).toBe(1);
    expect(act.disciplines).toEqual([["Sociology", 1]]);
  });
});
