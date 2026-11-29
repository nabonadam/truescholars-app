"use client";

import { useEffect } from "react";

declare global {
  interface Window { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] }
}

/** Reports one confirmed purchase to Google Ads (once per payment reference, even if the page is reloaded). */
export function AdsConversion({ sendTo, value, currency, transactionId }: { sendTo: string; value: number; currency: string; transactionId: string }) {
  useEffect(() => {
    const key = `ads-conv:${transactionId}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {}
    const fire = () => window.gtag?.("event", "conversion", { send_to: sendTo, value, currency, transaction_id: transactionId });
    if (window.gtag) fire();
    else {
      window.dataLayer = window.dataLayer || [];
      const t = setTimeout(fire, 1500); // the tag loads after the page
      return () => clearTimeout(t);
    }
  }, [sendTo, value, currency, transactionId]);
  return null;
}
