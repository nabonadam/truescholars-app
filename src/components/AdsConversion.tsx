"use client";

import { useEffect } from "react";

declare global {
  interface Window { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] }
}

/** Queues the event even before gtag.js has loaded: gtag.js reads the dataLayer queue when it arrives. */
function fireConversion(params: Record<string, unknown>) {
  window.dataLayer = window.dataLayer || [];
  const g = window.gtag ?? function gtag() { window.dataLayer!.push(arguments); }; // eslint-disable-line prefer-rest-params
  g("event", "conversion", params);
}

/** Reports a new account (free trial start) once per person, even across reloads and devices. */
export function SignupConversion({ sendTo, userId }: { sendTo: string; userId: string }) {
  useEffect(() => {
    const key = `ads-signup:${userId}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {}
    fireConversion({ send_to: sendTo, value: 1.0, currency: "USD", transaction_id: `signup-${userId}` });
  }, [sendTo, userId]);
  return null;
}

/** Reports one confirmed purchase to Google Ads (once per payment reference, even if the page is reloaded). */
export function AdsConversion({ sendTo, value, currency, transactionId }: { sendTo: string; value: number; currency: string; transactionId: string }) {
  useEffect(() => {
    const key = `ads-conv:${transactionId}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {}
    fireConversion({ send_to: sendTo, value, currency, transaction_id: transactionId });
  }, [sendTo, value, currency, transactionId]);
  return null;
}
