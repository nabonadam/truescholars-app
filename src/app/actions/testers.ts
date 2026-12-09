"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { clientIp, hit } from "@/server/rateLimit";
import { TesterError, approveTester, declineTester, signUpTester } from "@/server/testers";

export type TesterState = { error?: string; done?: boolean; again?: boolean } | undefined;

export async function testerSignUpAction(_: TesterState, form: FormData): Promise<TesterState> {
  // a field people never see: anything in it is a bot
  if (String(form.get("website") ?? "")) return { done: true };
  const db = getDb();
  if (!(await hit(db, `testers:ip:${clientIp(await headers())}`, 8, 3600))) return { error: "Too many sign-ups from your connection. Please try again in an hour." };
  try {
    const r = await signUpTester(db, Object.fromEntries(form));
    return { done: true, again: r.again };
  } catch (err) {
    if (err instanceof TesterError) return { error: err.message };
    throw err;
  }
}

export async function approveTesterAction(id: string, days: number) {
  await requireUser("ADMIN");
  try {
    const r = await approveTester(getDb(), id, days);
    revalidatePath("/admin/testers");
    return { ok: r.switchedOn ? "Access is on. They've been emailed." : "Approved. They've been emailed to create an account; access starts when they do." };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That didn't work." };
  }
}

export async function declineTesterAction(id: string) {
  await requireUser("ADMIN");
  await declineTester(getDb(), id);
  revalidatePath("/admin/testers");
}
