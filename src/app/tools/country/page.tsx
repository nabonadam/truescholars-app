import { Suspense } from "react";
import { Icon } from "@/components/Icons";
import { CountryDiagnostic } from "@/components/country/CountryDiagnostic";
import { getDataset, sliceFor } from "@/server/worldBank";

export const metadata = {
  title: "Country Diagnostic",
  description: "Pick any country and see how its fintech access, internet, trade and tax compare with its income group, its regional peers and the world. Step by step, on World Bank data. Free.",
};

// The data is fetched at request time and cached in memory, never at build time.
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ c?: string; vs?: string }> };

export default async function CountryDiagnosticPage({ searchParams }: Props) {
  const { c, vs } = await searchParams;
  return (
    <Suspense fallback={<Loading />}>
      <Body c={c} vs={vs} />
    </Suspense>
  );
}

const code = (s?: string) => s?.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);

async function Body({ c, vs }: { c?: string; vs?: string }) {
  const data = await getDataset().catch(() => null);
  if (!data) return <Loading failed />;
  const iso = code(c);
  const slice = iso ? sliceFor(data, iso, code(vs)) : null;
  const countries = data.countries.map(({ iso3, name, region, income }) => ({ iso3, name, region, income }));
  return <CountryDiagnostic countries={countries} slice={slice} />;
}

function Loading({ failed }: { failed?: boolean }) {
  return (
    <section className="relative overflow-hidden bg-green-deep text-white">
      <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:28px_28px]" />
      <div className="relative mx-auto max-w-6xl px-5 py-16">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber">
          <Icon name="globe" size={14} /> Country Diagnostic · Free
        </span>
        <h1 className="mt-5 max-w-2xl text-[38px] leading-[1.04] font-extrabold sm:text-[54px]">Find the constraints holding a country back.</h1>
        <div className="mt-8 flex max-w-xl items-center gap-4 rounded-md bg-white/10 px-5 py-4">
          {!failed && <span className="h-6 w-6 shrink-0 animate-spin rounded-full border-[3px] border-white/20 border-t-amber" aria-hidden="true" />}
          <p className="text-on-green-muted">
            {failed ? "The World Bank data didn't load. Their service may be busy; please refresh in a minute." : "Loading World Bank data for every country. This can take a minute or two right after an update."}
          </p>
        </div>
      </div>
    </section>
  );
}
