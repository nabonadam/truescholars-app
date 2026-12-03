import { or, sql, inArray } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import { cronMarks, users } from "@/db/schema";
import { notify } from "./notifications";

/** What users see when the AI provider refuses every request (credit used up, key revoked). */
export const AI_PAUSED = "We're improving our AI features right now, so they're paused for a short while. Everything else works as usual. Please check back soon.";

/**
 * True when Anthropic refused the request for an account reason that retrying won't fix:
 * the credit balance ran out, or the key was revoked or lacks permission.
 */
export function isAccountProblem(status: number, body: string) {
  if (status === 401 || status === 403) return true;
  return status === 400 && /credit balance|billing|purchase credits/i.test(body);
}

const WINDOW = 3 * 3_600_000;

/** Tells the admins (in the app and by email) at most once every three hours. Never throws. */
export async function reportAiOutage(status: number, body: string, given?: DB) {
  try {
    const db = given ?? getDb();
    const key = `ai-outage:${Math.floor(Date.now() / WINDOW)}`;
    const [fresh] = await db.insert(cronMarks).values({ key }).onConflictDoNothing().returning({ key: cronMarks.key });
    if (!fresh) return;
    const emails = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
    const admins = await db
      .select({ id: users.id })
      .from(users)
      .where(emails.length ? or(sql`'ADMIN'::role = any(${users.roles})`, inArray(sql`lower(${users.email})`, emails)) : sql`'ADMIN'::role = any(${users.roles})`);
    const why =
      status === 400
        ? "Anthropic says the credit balance has run out. Add credits in the Anthropic console."
        : "Anthropic rejected the API key (it may have been deleted, expired or lost permission). Put a working key in ANTHROPIC_API_KEY on Render.";
    for (const a of admins)
      await notify(db, {
        userId: a.id,
        kind: "TOOL_ACCESS",
        title: "AI features are paused: Anthropic is refusing requests",
        body: `${why} Until then users see "AI features are paused for a short while"; everything else works. (Anthropic replied ${status}: ${body.slice(0, 160)})`,
        link: "/admin/usage",
        cta: "Open AI usage",
      });
  } catch (err) {
    console.error("ai outage report", err);
  }
}
