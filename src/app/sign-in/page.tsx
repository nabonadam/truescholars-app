import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AuthShell } from "@/components/AuthShell";
import { SignInForm } from "@/components/AuthForms";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ changed?: string; next?: string; error?: string }> }) {
  const { changed, next, error } = await searchParams;
  // Already signed in: never show the login form again; go where they were heading.
  if ((await auth())?.user) redirect(next?.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
  return (
    <AuthShell next={next} title={changed ? "Password changed" : "Welcome back"} subtitle={changed ? "Log in with your new password. You've been signed out on all your devices." : "Sign in to your True Scholars account."}>
      {changed && (
        <p role="status" className="flex items-center gap-2 rounded-sm bg-green-tint px-4 py-3 text-sm font-medium text-green">
          <span className="grid size-5 flex-none place-items-center rounded-full bg-green text-[11px] text-white">✓</span> Your new password is saved.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-sm bg-amber-tint px-4 py-3 text-sm text-amber-deep">
          {error === "AccessDenied" ? "Google couldn't confirm that email address. Please use a Google account with a verified email, or sign in with your password." : "We couldn't sign you in with Google just now. Please try again, or use your email and password."}
        </p>
      )}
      <SignInForm next={next} />
    </AuthShell>
  );
}
