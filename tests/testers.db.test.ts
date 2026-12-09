import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { approveTester, claimTesterAccess, listTesters, signUpTester, testersCsv } from "@/server/testers";

let db: DB;
beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
  await d.insert(schema.users).values({ email: "boss@example.com", name: "Boss", roles: ["CLIENT", "ADMIN"] });
});

const form = { name: "Efua Mensah", email: "Efua@Example.com ", level: "PhD", stage: "Writing the review", topic: "Galamsey and youth migration in Ghana", phone: "", institution: "UCC" };

describe("tester sign-ups", () => {
  it("checks the form, saves once per email and tells the admins", async () => {
    await expect(signUpTester(db, { ...form, topic: "x" })).rejects.toThrow(/research topic/);
    await expect(signUpTester(db, { ...form, level: "Wizard" })).rejects.toThrow(/level/);
    expect(await signUpTester(db, form)).toEqual({ again: false });
    expect(await signUpTester(db, { ...form, institution: "KNUST" })).toEqual({ again: true });
    const rows = await listTesters(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].s).toMatchObject({ email: "efua@example.com", institution: "KNUST", phone: null, status: "new" });
    expect((await db.select().from(schema.notifications)).some((n) => n.link === "/admin/testers")).toBe(true);
    expect(testersCsv(rows)).toMatch(/Efua Mensah,efua@example.com,,KNUST,PhD/);
  });

  it("switches access on now with an account, or when the account is created", async () => {
    await signUpTester(db, form);
    const [s] = await db.select().from(schema.testerSignups);
    expect(await approveTester(db, s.id, 7)).toEqual({ switchedOn: false });
    const [u] = await db.insert(schema.users).values({ email: "efua@example.com", name: "Efua", roles: ["CLIENT"] }).returning();
    await claimTesterAccess(db, u.id, u.email);
    const access = await db.select().from(schema.toolAccess).where(eq(schema.toolAccess.userId, u.id));
    expect(access.map((x) => x.tool).sort()).toEqual(["find", "lit"]);
    const a = access[0];
    expect(a.accessUntil!.getTime()).toBeGreaterThan(Date.now() + 8 * 86_400_000); // after the trial, plus 7 days
    const [after] = await db.select().from(schema.testerSignups);
    expect(after.userId).toBe(u.id);
    await claimTesterAccess(db, u.id, u.email); // only once
    expect(await db.select().from(schema.toolAccess)).toHaveLength(2);
  });
});
