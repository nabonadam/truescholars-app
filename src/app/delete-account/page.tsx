import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Delete your account", description: "How to delete your The True Scholars account and data." };

/** A public page explaining account deletion (the app stores ask for one). */
export default function DeleteAccountInfo() {
  return (
    <section className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <span className="eyebrow">Your data</span>
      <h1 className="mt-2 text-3xl font-extrabold">Delete your account</h1>
      <div className="mt-4 flex flex-col gap-4 text-[16px] leading-relaxed">
        <p>You can delete your The True Scholars account at any time, on the website or in the app.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><Link href="/sign-in?next=/settings%23delete" className="font-bold text-green">Sign in</Link> and open <b>Account settings</b>.</li>
          <li>Go to <b>Delete account</b> and press <b>Delete my account</b>.</li>
          <li>Type DELETE to confirm.</li>
        </ol>
        <p><b>What is deleted, straight away:</b> your profile and photo, your email address and password, and everything you made with the tools (statistics, qualitative analyses, literature reviews and searches, questionnaires, articles and their audio, notes).</p>
        <p><b>What is kept:</b> if you bought or sold services in the marketplace, the record of those orders and payments is kept without your name, because the other person and the law require it.</p>
        <p>Can&apos;t sign in? Email <a href="mailto:hello@thetruescholars.com" className="font-bold text-green">hello@thetruescholars.com</a> from the address on your account and we&apos;ll delete it for you within 7 days.</p>
      </div>
    </section>
  );
}
