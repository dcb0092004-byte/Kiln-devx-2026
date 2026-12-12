import { LIQWID_APP_SOURCE, LIQWID_GRAPHQL, type Market } from "@kiln/shared";

// Liqwid's mainnet borrow rates, for reference (dev plan L9). borrowAPY is
// already a fraction (0.05 = 5%).

export const LIQWID_QUERY =
  "{ liqwid { data { markets(input: { perPage: 50, page: 0 }) { results { id displayName borrowAPY asset { hexName } } } } } }";

/** The USD stablecoin markets shown next to Aave. */
const SHOWN = ["USDCx", "USDM", "USDC"];

type LiqwidResponse = {
  data?: { liqwid?: { data?: { markets?: { results?: { id?: unknown; displayName?: unknown; borrowAPY?: unknown }[] } } } };
};

export function parseLiqwidMarkets(json: unknown): Market[] {
  const results = (json as LiqwidResponse)?.data?.liqwid?.data?.markets?.results;
  if (!Array.isArray(results)) throw new Error("Unexpected Liqwid response");
  const markets: Market[] = [];
  for (const id of SHOWN) {
    const r = results.find((m) => m.id === id);
    if (!r || typeof r.borrowAPY !== "number" || !Number.isFinite(r.borrowAPY)) continue;
    markets.push({
      id: `liqwid-${id.toLowerCase()}`,
      protocol: "Liqwid",
      chain: "Cardano mainnet",
      asset: typeof r.displayName === "string" ? r.displayName : id,
      borrowApr: r.borrowAPY,
      estMinutes: 1,
      receiveAssets: [],
      dataSource: "mainnet-reference",
    });
  }
  if (markets.length === 0) throw new Error("No stablecoin market in the Liqwid response");
  return markets;
}

export async function fetchLiqwidMarkets(fetchImpl: typeof fetch = fetch): Promise<Market[]> {
  const res = await fetchImpl(LIQWID_GRAPHQL, {
    method: "POST",
    headers: { "content-type": "application/json", "X-App-Source": LIQWID_APP_SOURCE },
    body: JSON.stringify({ query: LIQWID_QUERY }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Liqwid answered HTTP ${res.status}`);
  return parseLiqwidMarkets(await res.json());
}
