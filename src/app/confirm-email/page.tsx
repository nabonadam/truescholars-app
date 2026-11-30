import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ConfirmEmailPanel } from "@/components/ConfirmEmailPanel";
import { getDb } from "@/db";
import { users } from "@/db/schema";

export const metadata: Metadata = { title: "Confirm your email" };
export const dynamic = "force-dynamic";

/** Where accounts wait until they click the link in the confirmation email. */
export default async function ConfirmEmail() {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  if (session.user.verified) redirect("/dashboard");
  const [u] = await getDb().select({ email: users.email }).from(users).where(eq(users.id, session.user.id));
  return (
    <section className="mx-auto flex max-w-md flex-col gap-5 px-4 py-16">
      <div className="card flex flex-col gap-4 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-tint text-2xl" aria-hidden="true">✉️</span>
        <h1 className="text-2xl font-bold">Check your email</h1>
        <p className="text-ink-muted">
          We sent a confirmation link to <b className="text-ink">{u?.email}</b>. Click it to activate your account and start your free trial.
        </p>
        <ConfirmEmailPanel />
        <p className="text-[13px] text-ink-muted">Can&apos;t find it? Look in your spam or promotions folder. The link works for 3 days.</p>
      </div>
    </section>
  );
}
