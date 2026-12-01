import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { SignupConversion } from "./AdsConversion";
import { googleAdsId, signupLabel } from "./GoogleAds";

/**
 * Tells Google Ads about a new sign-up on the first page the person sees after creating the account
 * (confirm-email for email sign-ups, the tool or dashboard for Google sign-ups). Only accounts made in
 * the last 2 days; the transaction id stops Google counting the same person twice.
 */
export async function SignupTracker() {
  const id = googleAdsId();
  const label = signupLabel();
  if (!id || !label) return null;
  const user = (await auth())?.user;
  if (!user?.id) return null;
  try {
    const [row] = await getDb().select({ createdAt: users.createdAt }).from(users).where(eq(users.id, user.id));
    if (!row || Date.now() - row.createdAt.getTime() > 2 * 86_400_000) return null;
  } catch {
    return null;
  }
  return <SignupConversion sendTo={`${id}/${label}`} userId={user.id} />;
}
