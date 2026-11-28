"use server";

import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { paymentEvents } from "@/db/schema";
import { initializeTransaction, isTestMode, newReference, paymentsOpen } from "@/lib/paystack";

/** Starts a GH₵1 Paystack TEST payment so the whole loop can be checked before real orders exist. */
export async function startTestPayment() {
  const session = await auth();
  if (!session?.user?.email) redirect("/sign-in");
  if (!session.user.roles.includes("ADMIN")) throw new Error("Only admins can run payment checks.");
  if (!isTestMode()) throw new Error("Test payments are only available with Paystack test keys.");
  if (!paymentsOpen()) throw new Error("Payments are paused. Set PAYMENTS_ENABLED=1 to run a test payment.");

  const reference = newReference("test");
  const amountMinor = 100; // GH₵1.00
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

  await getDb().insert(paymentEvents).values({
    reference,
    userId: session.user.id,
    purpose: "test",
    amountMinor,
    currency: "GHS",
    status: "initialized",
  });

  const { authorization_url } = await initializeTransaction({
    email: session.user.email,
    amountMinor,
    currency: "GHS",
    reference,
    callbackUrl: `${appUrl}/payments/callback`,
    metadata: { purpose: "test", userId: session.user.id },
  });
  redirect(authorization_url);
}

/**
 * A real (live) GH₵2 payment an admin can make to check the whole plan flow end to end: Paystack checkout,
 * webhook, amount check and access switching on (1 day of the Statistics Assistant). Admins only.
 */
export async function startLiveCheckPayment() {
  const session = await auth();
  if (!session?.user?.email) redirect("/sign-in");
  if (!session.user.roles.includes("ADMIN")) throw new Error("Only admins can run payment checks.");
  if (!paymentsOpen()) throw new Error("Payments are paused. Set PAYMENTS_ENABLED=1 to run a payment check.");

  const reference = newReference("check");
  const amountMinor = 200; // GH₵2.00
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  await getDb().insert(paymentEvents).values({ reference, userId: session.user.id, purpose: "check", plan: "stats", months: 1, amountMinor, currency: "GHS", status: "initialized" });
  const { authorization_url } = await initializeTransaction({
    email: session.user.email,
    amountMinor,
    currency: "GHS",
    reference,
    callbackUrl: `${appUrl}/payments/callback?tool=stats`,
    metadata: { purpose: "tool", plan: "stats", months: 1, check: true, userId: session.user.id },
  });
  redirect(authorization_url);
}
