import { inArray, or, sql } from "drizzle-orm";
import type { DB } from "@/db";
import { users } from "@/db/schema";
import { notify } from "./notifications";

/** Tells every admin (by role, or listed in ADMIN_EMAILS). Never throws. */
export async function notifyAdmins(db: DB, n: { title: string; body: string; link: string }) {
  try {
    const emails = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
    const admins = await db
      .select({ id: users.id })
      .from(users)
      .where(emails.length ? or(sql`'ADMIN'::role = any(${users.roles})`, inArray(sql`lower(${users.email})`, emails)) : sql`'ADMIN'::role = any(${users.roles})`);
    for (const a of admins) await notify(db, { userId: a.id, kind: "TOOL_ACCESS", ...n, cta: "Review" }).catch(() => undefined);
  } catch (err) {
    console.error("notifyAdmins", err);
  }
}
