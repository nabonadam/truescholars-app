/**
 * Keeping sign-ups real and free trials to one per person.
 *
 * - Names can't carry links, web addresses or emojis (spam bots put adverts in the name field).
 * - Disposable inboxes can't sign up, and "+tags" or Gmail dots don't make a new address.
 * - Every visitor's browser gets a random device identifier (a first-party cookie, see middleware.ts).
 * - Each sign-up and each free-trial start is recorded with that device, a hash of the connection's IP
 *   address and the inbox behind the email. A second account on the same device or inbox gets no new
 *   trial; neither does one more account from a connection that has already started several.
 * Records outlive deleted accounts, so deleting and signing up again doesn't reset a trial.
 */

import { createHash } from "node:crypto";
import { and, count, eq, gt, isNull, ne, or } from "drizzle-orm";
import type { DB } from "@/db";
import { abuseMarks, users } from "@/db/schema";

export const DEVICE_COOKIE = "tts_did";
const DAY = 24 * 60 * 60 * 1000;

// ───────── addresses and names ─────────

/** The inbox behind an address: lower case, "+tags" dropped, and Gmail's dots ignored. Mirrors users.email_key. */
export function emailKey(email: string) {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return e;
  let local = e.slice(0, at).split("+")[0];
  let domain = e.slice(at + 1);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replace(/\./g, "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/** Throwaway-inbox services. Not exhaustive: the device and connection checks catch the rest. */
const DISPOSABLE = new Set(
  `0-mail.com 10minutemail.com 10minutemail.net 20minutemail.com 33mail.com anonbox.net anonymbox.com binkmail.com bobmail.info
  burnermail.io byom.de chacuo.net cuvox.de dayrep.com deadaddress.com discard.email discardmail.com discardmail.de dispostable.com
  dodgit.com dropmail.me drdrb.com einrot.com email-fake.com emailfake.com emailondeck.com emailtemporanea.net emltmp.com fakeinbox.com
  fakemail.net fakemailgenerator.com filzmail.com fleckens.hu getairmail.com getnada.com gufum.com guerrillamail.biz
  guerrillamail.com guerrillamail.de guerrillamail.info guerrillamail.net guerrillamail.org guerrillamailblock.com gustr.com harakirimail.com
  hidemail.de inboxbear.com inboxkitten.com incognitomail.org jetable.org jourrapide.com kasmail.com linshiyouxiang.net mail-temp.com
  mail.tm mailcatch.com maildrop.cc maildu.de mailforspam.com mailinator.com mailinator.net mailinator2.com mailnesia.com mailnull.com
  mailpoof.com mailsac.com mailtemp.info mailtothis.com meltmail.com mintemail.com moakt.cc moakt.com mohmal.com mvrht.com mytemp.email
  mytrashmail.com necub.com nwytg.net one-time.email onetimeemail.org rhyta.com sharklasers.com shitmail.me spam4.me spambog.com
  spambox.us spamgourmet.com spamherelots.com spamhole.com spaml.de superrito.com teleworm.us temp-mail.io temp-mail.org tempail.com
  tempemail.net tempinbox.com tempmail.com tempmail.dev tempmail.net tempmail.plus tempmailo.com tempr.email throwawaymail.com
  tmail.ws tmpeml.com tmpmail.net tmpmail.org trash-mail.com trashmail.com trashmail.de trashmail.io trashmail.net wegwerfmail.de
  wegwerfmail.net yopmail.com yopmail.fr yopmail.net zetmail.com`.split(/\s+/).filter(Boolean),
);

export function isDisposable(email: string) {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return DISPOSABLE.has(domain) || [...DISPOSABLE].some((d) => domain.endsWith(`.${d}`));
}

/** Why a name can't be used, or null. People's names don't carry links, addresses or emojis. */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (n.length > 80) return "Please enter a shorter name.";
  if (/https?:|www\.|[a-z0-9-]+\.(com|net|org|ly|io|co|ru|xyz|info|top|link|site|click|me|biz|bet|win)\b|@|\/\//i.test(n)) return "Please enter your name only, without links or addresses.";
  if (/\p{Extended_Pictographic}/u.test(n)) return "Please enter your name without emojis.";
  if (!/\p{L}/u.test(n)) return "Please enter your full name.";
  if ((n.match(/\d/g) ?? []).length > 4) return "Please enter your full name.";
  return null;
}

/** A first name that is safe to put in an email, or "" if the name looks like spam. */
export function safeFirstName(name?: string | null) {
  const n = (name ?? "").trim();
  if (!n || nameProblem(n)) return "";
  return n.split(/\s+/)[0].slice(0, 40);
}

// ───────── the request: device and connection ─────────

export function hashIp(ip: string) {
  if (!ip || ip === "unknown") return undefined;
  return createHash("sha256").update(`${process.env.AUTH_SECRET ?? "tts"}:${ip}`).digest("hex").slice(0, 32);
}

export type RequestMark = { deviceId?: string; ipHash?: string };

/** The device cookie and hashed IP of the current request; empty outside a request (tests, jobs). */
export async function requestMark(): Promise<RequestMark> {
  try {
    const { cookies, headers } = await import("next/headers");
    const [c, h] = await Promise.all([cookies(), headers()]);
    const deviceId = c.get(DEVICE_COOKIE)?.value;
    const { clientIp } = await import("./rateLimit");
    return { deviceId: deviceId && /^[a-zA-Z0-9-]{16,64}$/.test(deviceId) ? deviceId : undefined, ipHash: hashIp(clientIp(h)) };
  } catch {
    return {};
  }
}

// ───────── sign-ups ─────────

/** How many accounts one device, or one connection, may open in 30 days. */
const SIGNUPS_PER_DEVICE = 2;
const SIGNUPS_PER_CONNECTION = 8;

/** Why this sign-up is refused, or null. */
export async function signupProblem(db: DB, email: string, mark: RequestMark, now = new Date()): Promise<string | null> {
  if (isDisposable(email)) return "Please use your own email address. Temporary inboxes can't be used.";
  const key = emailKey(email);
  const [same] = await db.select({ id: users.id }).from(users).where(eq(users.emailKey, key)).limit(1);
  if (same) return "An account with this email already exists. Try signing in.";
  const since = new Date(now.getTime() - 30 * DAY);
  if (mark.deviceId) {
    const [{ n }] = await db.select({ n: count() }).from(abuseMarks).where(and(eq(abuseMarks.kind, "signup"), eq(abuseMarks.deviceId, mark.deviceId), gt(abuseMarks.createdAt, since)));
    if (n >= SIGNUPS_PER_DEVICE) return "You already have an account on this device. Please sign in instead.";
  }
  if (mark.ipHash) {
    const [{ n }] = await db.select({ n: count() }).from(abuseMarks).where(and(eq(abuseMarks.kind, "signup"), eq(abuseMarks.ipHash, mark.ipHash), gt(abuseMarks.createdAt, since)));
    if (n >= SIGNUPS_PER_CONNECTION) return "Too many new accounts from your connection. Please sign in, or contact us at hello@thetruescholars.com.";
  }
  return null;
}

export async function recordMark(db: DB, kind: string, userId: string, email: string | null | undefined, mark: RequestMark) {
  await db.insert(abuseMarks).values({ kind, userId, deviceId: mark.deviceId ?? null, ipHash: mark.ipHash ?? null, emailKey: email ? emailKey(email) : null });
}

// ───────── free trials ─────────

/** How many different accounts may start the same tool's trial from one connection in 30 days. */
const TRIALS_PER_CONNECTION = 3;

/**
 * Called when a person's free trial of a tool is about to start. Records it, and says why it should
 * not be free (a reason for the admin note) when this device or inbox already had that trial, or the
 * connection has started it for several other accounts.
 */
export async function repeatTrial(db: DB, kind: string, user: { id: string }, now = new Date(), mark?: RequestMark): Promise<string | null> {
  const m = mark ?? (await requestMark());
  const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, user.id));
  const key = u ? emailKey(u.email) : null;
  const others = (c: ReturnType<typeof eq>) => and(eq(abuseMarks.kind, kind), c, or(isNull(abuseMarks.userId), ne(abuseMarks.userId, user.id)));
  let reason: string | null = null;
  if (key) {
    const [hit] = await db.select({ id: abuseMarks.id }).from(abuseMarks).where(others(eq(abuseMarks.emailKey, key))).limit(1);
    if (hit) reason = "Free trial already used with this email address on another account.";
  }
  if (!reason && m.deviceId) {
    const [hit] = await db.select({ id: abuseMarks.id }).from(abuseMarks).where(others(eq(abuseMarks.deviceId, m.deviceId))).limit(1);
    if (hit) reason = "Free trial already used on this device by another account.";
  }
  if (!reason && m.ipHash) {
    const since = new Date(now.getTime() - 30 * DAY);
    const [{ n }] = await db.select({ n: count() }).from(abuseMarks).where(and(others(eq(abuseMarks.ipHash, m.ipHash)), gt(abuseMarks.createdAt, since)));
    if (n >= TRIALS_PER_CONNECTION) reason = `Free trial already started by ${n} other accounts on this connection in 30 days.`;
  }
  await db.insert(abuseMarks).values({ kind, userId: user.id, deviceId: m.deviceId ?? null, ipHash: m.ipHash ?? null, emailKey: key });
  return reason;
}
