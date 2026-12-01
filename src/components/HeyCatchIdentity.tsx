"use client";

import { analytics } from "@heycatch/sdk";
import { useEffect } from "react";

const FLAG = "ts_hc_identified";

/**
 * Tells HeyCatch who is signed in, so a person's visits join up across devices. Sign-out is a server
 * action that redirects, so the first page after it (no user here) resets the identity: whoever uses
 * the device next starts anonymous, not as the previous person.
 */
export function HeyCatchIdentity({ user }: { user: { id: string; email?: string | null; name?: string | null; signupDate?: string | null } | null }) {
  const id = user?.id;
  const email = user?.email;
  const name = user?.name;
  const signupDate = user?.signupDate;
  useEffect(() => {
    try {
      if (id) {
        analytics.setIdentity(id, { email: email ?? undefined, name: name ?? undefined }, signupDate ? { signup_date: signupDate } : undefined);
        localStorage.setItem(FLAG, "1");
      } else if (localStorage.getItem(FLAG)) {
        analytics.resetIdentity();
        localStorage.removeItem(FLAG);
      }
    } catch {
      // storage blocked (private mode): identity still works for this page
    }
  }, [id, email, name, signupDate]);
  return null;
}
