"use client";

import { KilnError } from "@kiln/shared";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { addressToBech32, lovelaceFromCborValue } from "./cardano";
import { DEMO_ADDRESS, USE_TX_STUB } from "./env";
import { isWalletRefusal } from "./errors";

// CIP-30 wallet connection (dev plan L2). Browser only: window.cardano is read
// after mount. The last wallet is remembered and reconnected without a prompt
// when the wallet still allows this site.

/** The CIP-30 calls Kiln uses (kiln-off-chain's builder takes this object as a wallet). */
export type Cip30Api = {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
  getBalance(): Promise<string>;
  getUsedAddresses(): Promise<string[]>;
  getUtxos(): Promise<string[] | null | undefined>;
  signTx(tx: string, partialSign?: boolean): Promise<string>;
  submitTx(tx: string): Promise<string>;
};

type Cip30Wallet = {
  name: string;
  icon: string;
  apiVersion?: string;
  enable(): Promise<Cip30Api>;
  isEnabled(): Promise<boolean>;
};

type CardanoGlobal = Record<string, Cip30Wallet | undefined>;

/** window.cardano, typed for CIP-30 (MeshJS declares its own narrower type for it). */
function cardanoGlobal(): CardanoGlobal | undefined {
  return (globalThis as { cardano?: CardanoGlobal }).cardano;
}

export type InstalledWallet = { id: string; name: string; icon: string };

export type Connected = {
  id: string;
  name: string;
  icon?: string;
  /** null for the demo wallet. */
  api: Cip30Api | null;
  /** bech32 */
  address: string;
  networkId: number;
  lovelace?: bigint;
  demo: boolean;
};

const KEY = "kiln.wallet";
const DEMO_ID = "demo";

/** The CIP-30 wallets the browser injected into window.cardano. */
export function installedWallets(cardano: CardanoGlobal | undefined = cardanoGlobal()): InstalledWallet[] {
  if (!cardano) return [];
  const seen = new Set<string>();
  const list: InstalledWallet[] = [];
  for (const [id, w] of Object.entries(cardano)) {
    if (!w || typeof w.enable !== "function" || typeof w.name !== "string" || seen.has(w.name)) continue;
    seen.add(w.name);
    list.push({ id, name: w.name, icon: w.icon });
  }
  return list;
}

type WalletContext = {
  wallets: InstalledWallet[];
  connected?: Connected;
  connecting: boolean;
  error?: KilnError;
  /** The demo wallet is offered when the lock is simulated (NEXT_PUBLIC_USE_TX_STUB=1). */
  demoAvailable: boolean;
  connect: (id: string) => Promise<void>;
  connectDemo: () => void;
  disconnect: () => void;
  refreshBalance: () => Promise<bigint | undefined>;
};

const Ctx = createContext<WalletContext | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<InstalledWallet[]>([]);
  const [connected, setConnected] = useState<Connected>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<KilnError>();

  const open = useCallback(async (id: string, api: Cip30Api) => {
    const w = cardanoGlobal()?.[id];
    const [networkId, change, balance] = await Promise.all([
      api.getNetworkId(),
      api.getChangeAddress(),
      api.getBalance().catch(() => undefined),
    ]);
    setConnected({
      id,
      name: w?.name ?? id,
      icon: w?.icon,
      api,
      address: addressToBech32(change),
      networkId,
      lovelace: balance === undefined ? undefined : safeLovelace(balance),
      demo: false,
    });
    localStorage.setItem(KEY, id);
  }, []);

  const connect = useCallback(
    async (id: string) => {
      setError(undefined);
      const w = cardanoGlobal()?.[id];
      if (!w) {
        setError(new KilnError("WALLET_NOT_INSTALLED", `No wallet "${id}" in this browser`));
        return;
      }
      setConnecting(true);
      try {
        await open(id, await w.enable());
      } catch (err) {
        setError(
          isWalletRefusal(err)
            ? new KilnError("SIGN_REJECTED", "The wallet refused the connection")
            : new KilnError("NETWORK_ERROR", `Could not connect ${w.name}: ${(err as Error)?.message ?? String(err)}`),
        );
      } finally {
        setConnecting(false);
      }
    },
    [open],
  );

  const connectDemo = useCallback(() => {
    if (!USE_TX_STUB) return;
    setError(undefined);
    setConnected({
      id: DEMO_ID,
      name: "Demo wallet",
      api: null,
      address: DEMO_ADDRESS,
      networkId: 0,
      demo: true,
    });
    localStorage.setItem(KEY, DEMO_ID);
  }, []);

  const disconnect = useCallback(() => {
    setConnected(undefined);
    setError(undefined);
    localStorage.removeItem(KEY);
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!connected?.api) return;
    const balance = await connected.api.getBalance().catch(() => undefined);
    const lovelace = balance === undefined ? undefined : safeLovelace(balance);
    setConnected((c) => (c?.api === connected.api ? { ...c, lovelace } : c));
    return lovelace;
  }, [connected]);

  // Wallet extensions inject window.cardano shortly after load: read it twice.
  useEffect(() => {
    const read = () => setWallets(installedWallets());
    read();
    const t = setTimeout(read, 600);
    return () => clearTimeout(t);
  }, []);

  // Reconnect the last wallet, without a prompt, if it still allows this site.
  useEffect(() => {
    const last = localStorage.getItem(KEY);
    if (!last) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      if (last === DEMO_ID) {
        connectDemo();
        return;
      }
      const w = cardanoGlobal()?.[last];
      try {
        if (!cancelled && w && (await w.isEnabled())) await open(last, await w.enable());
      } catch {
        // Stay disconnected; the user can connect again.
      }
    }, 650);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [connectDemo, open]);

  const value = useMemo(
    () => ({
      wallets,
      connected,
      connecting,
      error,
      demoAvailable: USE_TX_STUB,
      connect,
      connectDemo,
      disconnect,
      refreshBalance,
    }),
    [wallets, connected, connecting, error, connect, connectDemo, disconnect, refreshBalance],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function safeLovelace(cbor: string): bigint | undefined {
  try {
    return lovelaceFromCborValue(cbor);
  } catch {
    return undefined;
  }
}

export function useWallet(): WalletContext {
  const ctx = useContext(Ctx);
  if (ctx === null) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}
