import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { SITE_URL } from "@/lib/site";

/** The app has no home page of its own: signed-in people go to their dashboard, everyone else to the main site. */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth().catch(() => null);
  // keep campaign tags (utm_*, HeyCatch short links, Google's gclid) so the visit is still attributed
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    if (typeof v === "string" && (k.startsWith("utm_") || k === "gclid")) q.set(k, v.slice(0, 200));
  }
  const tail = q.size ? `?${q}` : "";
  redirect(session?.user ? `/dashboard${tail}` : `${SITE_URL}${tail}`);
}
