import type { GetMarketsResponse } from "@kiln/shared";
import { cacheLife } from "next/cache";

import { collectMarkets, liveSources } from "@/lib/markets";

// GET /api/markets (dev plan L9): Aave V3 Sepolia (live), Liqwid (mainnet
// reference) and the markets not supported yet. A failed source falls back to
// its sample row. Cached for 60 s.

export async function GET() {
  return Response.json(await markets());
}

async function markets(): Promise<GetMarketsResponse> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 60, expire: 3600 });
  return collectMarkets(liveSources());
}
