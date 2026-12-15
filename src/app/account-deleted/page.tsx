import Link from "next/link";

export const metadata = { title: "Account deleted" };

export default function AccountDeleted() {
  return (
    <section className="mx-auto max-w-xl px-4 py-16 text-center sm:px-6">
      <h1 className="text-3xl font-extrabold">Your account has been deleted</h1>
      <p className="mt-3 text-ink-muted">Your profile and everything you made with the tools have been removed. Thank you for having used The True Scholars.</p>
      <Link href="/" className="btn-primary mt-6 inline-flex">Back to the home page</Link>
    </section>
  );
}
