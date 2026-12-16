import Link from "next/link";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { unreadNotificationCount } from "@/server/notifications";
import { unreadByOrder } from "@/server/orderRoom";
import { AccountMenu } from "./AccountMenu";
import { HeaderBadges } from "./HeaderBadges";
import { Logo } from "./Logo";
import { site } from "@/lib/site";

export async function Header() {
  const session = await auth().catch(() => null); // no database yet → treat as signed out
  const user = session?.user;
  const unread = user ? await unreadNotificationCount(getDb(), user.id).catch(() => 0) : 0;
  const unreadMsgs = user
    ? await unreadByOrder(getDb(), user.id)
        .then((m) => [...m.values()].reduce((a, b) => a + b, 0))
        .catch(() => 0)
    : 0;
  const link = "text-sm font-medium text-on-green-muted no-underline hover:text-white whitespace-nowrap";
  return (
    <header className="site-header bg-green text-white">
      <nav className="mx-auto flex max-w-7xl items-center gap-x-1 px-3 py-2.5 sm:gap-x-4 sm:px-6" aria-label="Main">
        {user ? (
          <Link href="/dashboard" className="mr-auto min-w-0 no-underline" aria-label="The True Scholars: your dashboard">
            <Logo onDark />
          </Link>
        ) : (
          <a href={site("/")} className="mr-auto min-w-0 no-underline" aria-label="The True Scholars home">
            <Logo onDark />
          </a>
        )}
        {user ? (
          <>
            <Link href="/services" className={`${link} hidden lg:inline`}>Find experts</Link>
            {user.roles.includes("EXPERT") && <Link href="/jobs" className={`${link} hidden lg:inline`}>Find work</Link>}
            <Link href="/orders" className={`${link} hidden md:inline`}>Orders</Link>
            <Link href="/tools/stats" className={`${link} hidden md:inline`}>Statistics</Link>
            <Link href="/tools/qual" className={`${link} hidden lg:inline`}>Qualitative</Link>
            <Link href="/tools/lit" className={`${link} hidden xl:inline`}>Literature</Link>
            <Link href="/tools/data" className={`${link} hidden 2xl:inline`}>Paper to Data</Link>
            <Link href="/tools/find" className={`${link} hidden 2xl:inline`}>Find papers</Link>
            <Link href="/tools/listen" className={`${link} hidden 2xl:inline`}>Listen</Link>
            <Link href="/tools/map" className={`${link} hidden 2xl:inline`}>Map</Link>
            <Link href="/tools/xray" className={`${link} hidden 2xl:inline`}>X-ray</Link>
            <Link href="/jobs/new" className="mr-1 hidden min-h-10 items-center rounded-full bg-amber px-4 text-sm font-bold text-ink no-underline md:inline-flex">Post a job</Link>
            <HeaderBadges messages={unreadMsgs} notifications={unread} />
            <AccountMenu name={user.name ?? ""} email={user.email ?? ""} roles={user.roles} image={user.image} />
          </>
        ) : (
          <>
            <Link href="/services" className={`${link} hidden md:inline`}>Find experts</Link>
            <Link href="/tools/stats" className={`${link} hidden lg:inline`}>Statistics <span className="ml-0.5 rounded-full bg-amber px-1.5 py-px text-[10.5px] font-bold text-ink">Free trial</span></Link>
            <Link href="/tools/qual" className={`${link} hidden xl:inline`}>Qualitative Studio</Link>
            <a href={site("/how-it-works/")} className={`${link} hidden lg:inline`}>How it works</a>
            <Link href="/jobs" className={`${link} hidden lg:inline`}>For experts</Link>
            <Link href="/sign-in" className="px-2 text-sm font-medium text-white no-underline">Log in</Link>
            <Link href="/sign-up" className="btn-amber">Join free</Link>
          </>
        )}
      </nav>
    </header>
  );
}
