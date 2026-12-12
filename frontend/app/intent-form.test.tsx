import { RISK_PARAMS } from "@kiln/shared";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FlowProvider } from "@/lib/flow";
import { I18nProvider } from "@/lib/i18n";
import { solver } from "@/lib/solver-client";
import { IntentForm } from "./intent-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/env", () => ({ USE_TX_STUB: false }));
vi.mock("@/lib/wallet", () => ({
  useWallet: () => ({ connected: { address: "owner", networkId: 0, lovelace: 5_000_000_000n } }),
}));
vi.mock("@/lib/use-solver-config", () => ({
  useSolverConfig: () => ({ config: { ...RISK_PARAMS, simulatedPrice: true, maxBorrowUsdc: 100, adaUsdPrice: 0.4 } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const page = () => render(<I18nProvider><FlowProvider><IntentForm /></FlowProvider></I18nProvider>);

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
