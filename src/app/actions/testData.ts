"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { requireUser } from "@/server/guards";
import { removeTestOrder } from "@/server/testData";

export async function removeTestOrderAction(form: FormData) {
  await requireUser("ADMIN");
  const id = String(form.get("orderId") ?? "");
  if (id) await removeTestOrder(getDb(), id).catch((e) => console.error("remove test order", e));
  revalidatePath("/admin/test-data");
  revalidatePath("/admin");
}
