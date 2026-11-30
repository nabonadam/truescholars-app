"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { resendVerificationAction, signOutAction } from "@/app/actions/auth";

/** Resend button, a manual "I've confirmed" check, and a quiet check every few seconds (the link may be opened on another device). */
export function ConfirmEmailPanel() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 6000);
    return () => clearInterval(t);
  }, [router]);
  return (
    <div className="flex flex-col gap-3">
      <button type="button" onClick={() => router.refresh()} className="btn-primary w-full">I&apos;ve confirmed, continue</button>
      <button type="button" disabled={busy} onClick={() => start(async () => setMsg(await resendVerificationAction()))} className="btn-outline w-full">
        {busy ? "Sending…" : "Send the email again"}
      </button>
      {msg && <p role="status" className={`text-sm ${msg.error ? "text-red-700" : "font-bold text-green"}`}>{msg.error ?? msg.ok}</p>}
      <form action={signOutAction}>
        <button className="text-sm font-bold text-ink-muted underline">Wrong email? Sign out</button>
      </form>
    </div>
  );
}
