import { cleanup, fireEvent, render } from "@testing-library/react";
import type { OrderView, PriceDrop } from "@kiln/shared";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { solver } from "@/lib/solver-client";
import { Simulation } from "./simulation";

const id = "ab".repeat(32);
vi.mock("next/navigation", () => ({ useParams: () => ({ orderId: id }) }));
vi.mock("@/lib/wallet", () => ({ useWallet: () => ({ connected: { address: "owner", networkId: 0 } }) }));
HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup(state: PriceDrop["state"], ownerAddress = "owner") {
  const priceDrop: PriceDrop = { reserveLovelace: "67950552", expiresAt: Date.now() + 600000,
    state, basePrice: 0.4, stressPrice: 0.141509, topUpTxHash: state === "confirmed" ? "cc".repeat(32) : undefined };
  const order = { id, terms: { ownerAddress, collateralLovelace: "530000000", borrowAmount: "50000000" }, priceDrop } as OrderView;
  vi.spyOn(solver, "getOrder").mockImplementation(async () => order);
  const post = vi.spyOn(solver, "priceDrop").mockImplementation(async () => {
    order.priceDrop = { ...priceDrop, state: "running" };
    return { ok: true };
  });
  return { view: render(<I18nProvider><Simulation /></I18nProvider>), post };
}

it("keeps previews and cancellation read-only and waits for chain evidence after confirmation", async () => {
  const { view, post } = setup("ready");
  fireEvent.click(await view.findByText("Price drop"));
  expect(view.getByText("$0.141509")).toBeTruthy();
  fireEvent.click(view.getByText("After top-up"));
  expect(view.getByText("597.950552 tADA")).toBeTruthy();
  fireEvent.click(view.getByText(/Run on Preprod/));
  fireEvent.click(view.getByText("Cancel"));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(view.getByText(/Run on Preprod/));
  fireEvent.click(view.getByText("Confirm price drop"));
  await view.findByText(/awaiting on-chain confirmation/);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(id, "owner", expect.objectContaining({ stressPrice: 0.141509 }));
  expect(view.queryByText("Top-up confirmed on Cardano")).toBeNull();
});

it.each(["expired", "offline", "confirmed", "running"] as const)("blocks another trigger when %s", async state => {
  const { view, post } = setup(state);
  await view.findByText("Price drop");
  expect(view.queryByText(/Run on Preprod/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("requires the matching wallet to run a live drop", async () => {
  const { view, post } = setup("ready", "other");
  const button = await view.findByRole("button", { name: /Run on Preprod/ });
  expect(button.hasAttribute("disabled")).toBe(true);
  fireEvent.click(button);
  expect(post).not.toHaveBeenCalled();
});
