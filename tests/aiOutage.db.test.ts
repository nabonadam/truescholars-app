import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DB } from "@/db";
import * as schema from "@/db/schema";
import { AI_PAUSED, isAccountProblem, reportAiOutage } from "@/server/aiOutage";
import { claude } from "@/server/qualAnalysis";

vi.mock("@/lib/mailer", async (orig) => ({ ...(await orig<typeof import("@/lib/mailer")>()), sendEmail: vi.fn(async () => true) }));

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
});

describe("AI outage", () => {
  it("tells account problems apart from ordinary busy errors", () => {
    expect(isAccountProblem(400, '{"error":{"message":"Your credit balance is too low to access the Anthropic API."}}')).toBe(true);
    expect(isAccountProblem(401, "invalid x-api-key")).toBe(true);
    expect(isAccountProblem(529, "overloaded")).toBe(false);
    expect(isAccountProblem(400, "max_tokens too large")).toBe(false);
  });

  it("shows users the paused message instead of 'busy'", async () => {
    process.env.ANTHROPIC_API_KEY = "test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":{"message":"Your credit balance is too low"}}', { status: 400 })));
    await expect(claude("s", "u", 100)).rejects.toThrow(AI_PAUSED);
  });

  it("notifies each admin once per three hours", async () => {
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: "./drizzle" });
    const db = d as unknown as DB;
    const [a] = await d.insert(schema.users).values({ email: "admin@example.com", roles: ["CLIENT", "ADMIN"] }).returning();
    await d.insert(schema.users).values({ email: "user@example.com" });
    await reportAiOutage(400, "credit balance is too low", db);
    await reportAiOutage(400, "credit balance is too low", db);
    const notes = await d.select().from(schema.notifications);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: a.id, link: "/admin/usage" });
    expect(notes[0].title).toMatch(/paused/);
  });
});
