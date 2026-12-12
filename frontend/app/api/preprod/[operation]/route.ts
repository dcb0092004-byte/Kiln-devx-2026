// Only these public reads are needed to build in the browser.
type Context = { params: Promise<{ operation: string }> };
async function read(path: string, body?: object) {
  const res = await fetch("https://preprod.koios.rest/api/v1/" + path, {
    method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, cache: "no-store", signal: AbortSignal.timeout(15000),
  });
  return new Response(res.body, { status: res.status, headers: { "Content-Type": "application/json" } });
}
export async function GET(request: Request, ctx: Context) {
  const { operation } = await ctx.params;
  const epoch = new URL(request.url).searchParams.get("_epoch_no") ?? "";
  if (operation === "tip") return read("tip");
  if (operation === "epoch_params" && /^\d{1,8}$/.test(epoch)) return read("epoch_params?_epoch_no=" + epoch);
  return new Response(null, { status: 404 });
}
export async function POST(request: Request, ctx: Context) {
  const { operation } = await ctx.params;
  if (operation !== "address_info") return new Response(null, { status: 404 });
  const body = await request.json().catch(() => null);
  const address = body?._addresses?.[0];
  if (typeof address !== "string" || !/^addr_test1[a-z0-9]{50,110}$/.test(address)) return new Response(null, { status: 400 });
  return read(operation, { _addresses: [address] });
}
