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
    <div>
      <section className="relative overflow-hidden bg-green-deep text-white">
        <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:28px_28px]" />
        <div className="relative mx-auto max-w-6xl px-5 py-10 sm:py-12">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[12.5px] font-bold text-amber">
            <Icon name="globe" size={14} /> Country Diagnostic · Free
          </span>
          <h1 className="mt-4 text-[34px] leading-[1.08] font-extrabold sm:text-[46px]">Where does your country stand?</h1>
          <p className="mt-3 max-w-2xl text-[17px] text-on-green-muted">
            Choose a region and a country, then work through four models: fintech access, internet, trade and tax. At each step you compare the country with
            the average for its income group, its regional peers and the world.
          </p>
        </div>
      </section>
      <section className="px-5 py-8 sm:py-10">
        <Suspense fallback={<Loading />}>
          <Body c={c} vs={vs} />
        </Suspense>
      </section>
    </div>
  );
}

async function Body({ c, vs }: { c?: string; vs?: string }) {
  const data = await getDataset().catch(() => null);
  if (!data)
    return (
      <div className="card mx-auto max-w-3xl text-center">
        <h2 className="text-2xl font-bold">The World Bank data didn&apos;t load</h2>
        <p className="mt-2 text-ink-muted">Their service may be busy. Please refresh in a minute.</p>
      </div>
    );
  const iso = c?.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
  const slice = iso ? sliceFor(data, iso, vs?.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3)) : null;
  const countries = data.countries.map(({ iso3, name, region, income }) => ({ iso3, name, region, income }));
  return <CountryDiagnostic countries={countries} slice={slice} />;
}

function Loading() {
  return (
    <div className="card mx-auto flex max-w-3xl items-center gap-4">
      <span className="h-6 w-6 shrink-0 animate-spin rounded-full border-[3px] border-green/20 border-t-green" aria-hidden="true" />
      <p className="text-ink-muted">Loading World Bank data for every country. This can take a minute or two right after an update.</p>
    </div>
  );
}
