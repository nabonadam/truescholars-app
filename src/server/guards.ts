import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";

/**
 * Server-side guard: returns the session user or redirects to sign-in; 404s if the role is missing.
 * Accounts must confirm their email first: until then they are sent to /confirm-email.
 */
export async function requireUser(role?: "CLIENT" | "EXPERT" | "ADMIN", opts: { allowUnverified?: boolean } = {}) {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  if (!session.user.verified && !opts.allowUnverified) redirect("/confirm-email");
  if (role && !session.user.roles.includes(role)) notFound();
  return session.user;
}

/** For API routes: the signed-in user with a confirmed email, or null. */
export async function verifiedUser() {
  const session = await auth();
  return session?.user?.verified ? session.user : null;
}
