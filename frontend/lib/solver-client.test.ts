import { KilnError } from "@kiln/shared";
import { describe, expect, it } from "vitest";

import { createSolverClient } from "./solver-client";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("solver-client", () => {
  it("calls the Solver's paths and returns their bodies", async () => {
    const seen: [string, string | undefined][] = [];
    const client = createSolverClient("http://solver.test/", async (url, init) => {
      seen.push([String(url), init?.method]);
      return json(201, { orderId: "ab" });
    });
    expect(await client.createOrder({ terms: {} as never, lockTxHash: "ab" })).toEqual({ orderId: "ab" });
    await client.getPositions("addr_test1 x");
    expect(seen).toEqual([
      ["http://solver.test/orders", "POST"],
      ["http://solver.test/positions?owner=addr_test1%20x", undefined],
    ]);
  });

  it("reads the uncached USDCx cap without rounding it or inventing inventory", async () => {
    const limit = (maxPrincipal: unknown) => createSolverClient("http://s", async (url, init) => {
      expect(url).toBe("http://s/usdcx-limit");
      expect(init?.cache).toBe("no-store");
      return json(200, { maxPrincipal });
    }).usdcxLimit();
    expect(await limit("15000001")).toBe("15.000001");
    expect(await limit("0")).toBe("0");
    await expect(limit("-1")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    await expect(limit(undefined)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("rejects incomplete quotes instead of substituting a price or a borrowing limit", async () => {
    const client = createSolverClient("http://s", async () => json(200, { adaUsdPrice: 0.4 }));
    await expect(client.config()).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("throws the Solver's error code on non-2xx", async () => {
    const client = createSolverClient("http://s", async () =>
      json(422, { error: { code: "LTV_TOO_HIGH", message: "too much" } }),
    );
    await expect(client.config()).rejects.toMatchObject({ code: "LTV_TOO_HIGH", message: "too much" });
  });

  it("maps an unreachable Solver to NETWORK_ERROR", async () => {
    const client = createSolverClient("http://s", async () => {
      throw new TypeError("fetch failed");
    });
    const err = await client.health().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KilnError);
    expect((err as KilnError).code).toBe("NETWORK_ERROR");
  });
});
