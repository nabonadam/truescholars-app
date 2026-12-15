import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { deleteAccount } from "@/server/account";
import { registerDevice } from "@/server/push";

let db: DB;
beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as DB;
});

const user = async (email: string) => (await db.insert(schema.users).values({ email, name: email.split("@")[0], roles: ["CLIENT"], passwordHash: "x" }).returning())[0];

describe("deleting an account", () => {
  it("removes a person and everything they made", async () => {
    const u = await user("kofi@example.com");
    await db.insert(schema.listenDocs).values({ ownerId: u.id, title: "Paper" });
    await registerDevice(db, u.id, "token-abcdefghijklmnopqrstuvwxyz", "ios");
    expect(await deleteAccount(db, u.id)).toEqual({ anonymised: false });
    expect(await db.select().from(schema.users).where(eq(schema.users.id, u.id))).toHaveLength(0);
    expect(await db.select().from(schema.listenDocs)).toHaveLength(0);
    expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
  });

  it("anonymises when past orders are on record, and refuses while an order is open", async () => {
    const client = await user("ama@example.com");
    const expert = await user("efua@example.com");
    const [o] = await db.insert(schema.orders).values({ clientId: client.id, expertId: expert.id, title: "Edit my chapter", totalMinor: 5000, currency: "GHS", feeBps: 1000, status: "ACTIVE" } as typeof schema.orders.$inferInsert).returning();
    await db.insert(schema.listenDocs).values({ ownerId: client.id, title: "My paper" });
    await expect(deleteAccount(db, client.id)).rejects.toThrow(/order in progress/);
    await db.update(schema.orders).set({ status: "COMPLETED" }).where(eq(schema.orders.id, o.id));
    expect(await deleteAccount(db, client.id)).toEqual({ anonymised: true });
    const [left] = await db.select().from(schema.users).where(eq(schema.users.id, client.id));
    expect(left).toMatchObject({ name: "Deleted user", passwordHash: null, image: null });
    expect(left.email).toMatch(/@deleted\.invalid$/);
    expect(await db.select().from(schema.listenDocs)).toHaveLength(0); // their own work is gone
    expect(await db.select().from(schema.orders)).toHaveLength(1); // the order record stays
  });
});
