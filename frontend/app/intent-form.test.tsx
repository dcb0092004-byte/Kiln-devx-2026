import { RISK_PARAMS } from "@kiln/shared";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FlowProvider } from "@/lib/flow";
import { I18nProvider } from "@/lib/i18n";
import { solver } from "@/lib/solver-client";
import { IntentForm } from "./intent-form";
import StrategyPage from "./strategy/page";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/env", () => ({ USE_TX_STUB: false }));
vi.mock("@/lib/wallet", () => ({
  useWallet: () => ({ refreshBalance: async () => 5_000_000_000n, connected: { address: "owner", networkId: 0, lovelace: 5_000_000_000n } }),
}));
vi.mock("@/lib/use-solver-config", () => ({
  useSolverConfig: () => ({ config: { ...RISK_PARAMS, simulatedPrice: true, maxBorrowUsdc: 100, adaUsdPrice: 0.4 } }),
}));

afterEach(() => {
  cleanup();
  push.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const screen = (step = <IntentForm />) => <I18nProvider><FlowProvider>{step}</FlowProvider></I18nProvider>;
const page = () => render(screen());

it("caps MAX, AI and standard borrowing only for the selected delivery network", async () => {
  vi.spyOn(solver, "usdcxLimit").mockResolvedValue("15");
  const view = page();
  const amount = (view.getByRole("textbox") as HTMLInputElement);
  const ai = (view.getByRole("button", { name: /Generate strategies/ }) as HTMLButtonElement);
  const standard = (view.getByRole("button", { name: /Standard borrowing/ }) as HTMLButtonElement);
  fireEvent.change(amount, { target: { value: "50" } });
  fireEvent.click(view.getByLabelText(/USDCx · Cardano/));
  await view.findByText(/up to 15 USDCx/);
  expect(ai.disabled).toBe(true);
  expect(standard.disabled).toBe(true);
  fireEvent.click(view.getByText("MAX"));
  expect(amount.value).toBe("15");
  expect(ai.disabled).toBe(false);
  expect(standard.disabled).toBe(false);
  fireEvent.change(amount, { target: { value: "50" } });
  fireEvent.click(view.getByLabelText(/USDC · Sepolia/));
  expect(amount.value).toBe("50");
  expect(ai.disabled).toBe(false);
  expect(standard.disabled).toBe(false);
});

it("does not offer the protocol maximum when the bridge is unavailable", async () => {
  vi.spyOn(solver, "usdcxLimit").mockRejectedValue(new Error("offline"));
  const view = page();
  fireEvent.change(view.getByRole("textbox"), { target: { value: "1" } });
  fireEvent.click(view.getByLabelText(/USDCx · Cardano/));
  await view.findByText(/USDCx delivery is unavailable/);
  expect(view.queryByText("MAX")).toBeNull();
  expect((view.getByRole("button", { name: /Generate strategies/ }) as HTMLButtonElement).disabled).toBe(true);
});

it("only plans on request and invalidates the selected collateral split after an edit", async () => {
  const proposal = { recommended: "balanced", buffers: { liquid: 0, balanced: 6, cautious: 15 } };
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    expect(JSON.parse(String(init.body))).toEqual({
      borrowUsdc: "50", receiveChain: "ethereum-sepolia", riskPreference: "balanced", termPreference: "30d",
    });
    return Response.json({ proposal });
  });
  vi.stubGlobal("fetch", request);
  const view = page();
  const amount = view.getByRole("textbox");
  fireEvent.change(amount, { target: { value: "50" } });
  fireEvent.click(view.getByLabelText("30 days"));
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: /Generate strategies/ }));
  await view.findByRole("button", { name: /View strategies/ });
  expect(push).toHaveBeenCalledWith("/strategy");
  expect(view.queryByText("DeepSeek pick")).toBeNull();
  view.rerender(screen(<StrategyPage />));
  expect(view.getByText("Strategy").parentElement?.getAttribute("aria-current")).toBe("step");
  const compare = view.getByRole("button", { name: /Compare markets/ }) as HTMLButtonElement;
  expect(compare.disabled).toBe(true);
  fireEvent.click(view.getByText("DeepSeek pick"));
  expect(compare.disabled).toBe(false);
  expect(view.getByText("530 tADA")).toBeTruthy();
  expect(view.getByText("67.950552 tADA")).toBeTruthy();
  expect(view.getByText(/33\.85 tADA upfront, \+2\.2 percentage points/)).toBeTruthy();
  fireEvent.click(view.getByRole("button", { name: /Compare risk details/ }));
  expect(view.getAllByText("Liquidation price")).toHaveLength(3);
  fireEvent.click(view.getByRole("button", { name: /Hide risk details/ }));
  fireEvent.click(compare);
  expect(push).toHaveBeenLastCalledWith("/compare");

  view.unmount();
  const restored = render(screen(<StrategyPage />));
  expect((restored.getByRole("radio", { name: /Balanced/ }) as HTMLInputElement).checked).toBe(true);
  restored.rerender(screen());
  fireEvent.click(restored.getByRole("button", { name: /View strategies/ }));
  expect(push).toHaveBeenLastCalledWith("/strategy");
  fireEvent.change(restored.getByRole("textbox"), { target: { value: "25" } });
  expect(restored.queryByText(/View strategies/)).toBeNull();
  restored.rerender(screen(<StrategyPage />));
  expect(restored.queryByText("67.950552 tADA")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps failed planning on Amount and lets standard borrowing bypass Strategy", async () => {
  const request = vi.fn(async () => Response.json({}, { status: 502 }));
  vi.stubGlobal("fetch", request);
  const view = page();
  fireEvent.change(view.getByRole("textbox"), { target: { value: "50" } });
  fireEvent.click(view.getByRole("button", { name: /Generate strategies/ }));
  await view.findByText(/Couldn’t generate strategies/);
  expect(push).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: /Standard borrowing/ }));
  expect(push).toHaveBeenCalledWith("/compare");
  expect(request).toHaveBeenCalledTimes(1);
});

it("blocks a saved strategy if the Cardano delivery limit falls below the loan", async () => {
  vi.spyOn(solver, "usdcxLimit").mockResolvedValueOnce("80").mockResolvedValue("10");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    proposal: { recommended: "balanced", buffers: { liquid: 0, balanced: 6, cautious: 15 } },
  })));
  const view = page();
  fireEvent.change(view.getByRole("textbox"), { target: { value: "50" } });
  fireEvent.click(view.getByLabelText(/USDCx · Cardano/));
  await view.findByText(/up to 80 USDCx/);
  fireEvent.click(view.getByRole("button", { name: /Generate strategies/ }));
  await view.findByRole("button", { name: /View strategies/ });
  view.rerender(screen(<StrategyPage />));
  await view.findByText(/up to 10 USDCx/);
  expect(view.queryByRole("button", { name: /Compare markets/ })).toBeNull();
  expect(view.getByRole("link", { name: /Edit request/ }).getAttribute("href")).toBe("/");
});

it("keeps a draft for Back without applying protection to a standard loan", async () => {
  const request = vi.fn(async () => Response.json({
    proposal: { recommended: "balanced", buffers: { liquid: 0, balanced: 6, cautious: 15 } },
  }));
  vi.stubGlobal("fetch", request);
  const saved = () => JSON.parse(sessionStorage.getItem("kiln.flow.v1")!);
  const view = page();
  fireEvent.change(view.getByRole("textbox"), { target: { value: "50" } });
  fireEvent.click(view.getByRole("button", { name: /Generate strategies/ }));
  await view.findByRole("button", { name: /View strategies/ });
  view.rerender(screen(<StrategyPage />));
  fireEvent.click(view.getByText("DeepSeek pick"));
  fireEvent.click(view.getByRole("button", { name: /Continue with standard borrowing/ }));
  expect(push).toHaveBeenLastCalledWith("/compare");
  expect(saved().mode).toBe("standard");
  expect(saved().quote).toBeUndefined();
  view.unmount();

  const back = render(screen(<StrategyPage />));
  expect((back.getByRole("radio", { name: /Balanced/ }) as HTMLInputElement).checked).toBe(true);
  fireEvent.click(back.getByRole("button", { name: /Compare markets/ }));
  expect(saved().mode).toBe("protected");
  expect(saved().quote.selected).toBe("balanced");
  expect(saved().riskAccepted).toBe(false);
  fireEvent.click(back.getByRole("button", { name: /Continue with standard borrowing/ }));
  back.rerender(screen());
  fireEvent.click(back.getByLabelText("90 days"));
  expect(saved().savedQuote).toBeUndefined();
  expect(back.queryByText(/View strategies/)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
