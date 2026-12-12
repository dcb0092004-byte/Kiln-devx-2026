"use client";

import type { ReactNode } from "react";

import { FlowProvider } from "@/lib/flow";
import { I18nProvider } from "@/lib/i18n";
import { WalletProvider } from "@/lib/wallet";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <WalletProvider>
        <FlowProvider>{children}</FlowProvider>
      </WalletProvider>
    </I18nProvider>
  );
}
