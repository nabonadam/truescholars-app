import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ConnectBrowser } from "@/components/connector/ConnectBrowser";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect the Connector" };

export default async function ConnectPage() {
  const session = await auth();
  if (!session?.user) redirect("/sign-in?next=/connector/connect");
  if (!session.user.verified) redirect("/confirm-email");
  return (
    <section className="mx-auto max-w-xl px-4 py-12 sm:px-6">
      <Link href="/connector" className="text-sm font-bold text-green">‹ About the Connector</Link>
      <div className="mt-4">
        <ConnectBrowser />
      </div>
    </section>
  );
}
