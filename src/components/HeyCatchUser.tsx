import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { HeyCatchIdentity } from "./HeyCatchIdentity";

/** Passes the signed-in person (or nobody) to HeyCatch on every page. */
export async function HeyCatchUser() {
  const user = (await auth())?.user;
  if (!user?.id) return <HeyCatchIdentity user={null} />;
  let signupDate: string | null = null;
  try {
    const [row] = await getDb().select({ createdAt: users.createdAt }).from(users).where(eq(users.id, user.id));
    signupDate = row?.createdAt.toISOString() ?? null;
  } catch {
    // the identity still goes through without the date
  }
  return <HeyCatchIdentity user={{ id: user.id, email: user.email, name: user.name, signupDate }} />;
}
