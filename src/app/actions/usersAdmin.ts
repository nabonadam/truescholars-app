"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { deleteAccount } from "@/server/account";
import { requireUser } from "@/server/guards";

/** An admin deletes an account (spam, fake sign-ups). Admin accounts can't be deleted this way. */
export async function deleteUserAction(form: FormData) {
  const me = await requireUser("ADMIN");
  const id = String(form.get("userId") ?? "");
  if (!id || id === me.id) return;
  const db = getDb();
  const [u] = await db.select({ roles: users.roles }).from(users).where(eq(users.id, id));
  if (!u || u.roles.includes("ADMIN")) return;
  await deleteAccount(db, id).catch((e) => console.error("admin delete", e));
  revalidatePath("/admin/users");
  revalidatePath("/admin");
}
