// HeyCatch business events the server is the one to know about: new accounts and payments.
// Server calls send at once and never throw; each names the same user id the browser identifies with.
import { analytics } from "@heycatch/sdk/server";

analytics.init({ projectKey: "hck_pk_HQolEhYofN6D9ZMz7lMlL5HJkCnaQxRb" });

type Props = Record<string, string | number | boolean | null | undefined>;

/** HeyCatch takes null but not undefined: drop the gaps. */
function clean(p: Props = {}) {
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Record<string, string | number | boolean | null>;
}

export async function trackServerEvent(userId: string, event: string, props: Props = {}, person?: { set?: Props; once?: Props }) {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return; // tests never reach the real dashboard
  try {
    if (person) await analytics.setIdentity(userId, clean(person.set), person.once && clean(person.once));
    await analytics.trackEvent(event, clean(props), { userId });
  } catch (err) {
    console.error("heycatch", event, err); // analytics must never break a sign-up or a payment
  }
}
