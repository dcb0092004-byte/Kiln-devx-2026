import type { Metadata } from "next";
import { Fraunces, Instrument_Sans, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";

import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Providers } from "@/components/providers";

import "./globals.css";

const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], axes: ["SOFT", "opsz"] });
const instrument = Instrument_Sans({ variable: "--font-instrument", subsets: ["latin"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Kiln: borrow USDC against tADA",
  description: "Lock tADA on Cardano; Kiln borrows USDC on Aave and delivers it to you. Testnet demo.",
};

function FieldRings() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
      <svg width="1200" height="1200" viewBox="0 0 1200 1200" fill="none" className="absolute -right-[380px] top-5">
        <circle cx="600" cy="600" r="150" stroke="#f5f7fb" strokeOpacity="0.07" />
        <circle cx="600" cy="600" r="230" stroke="#f5f7fb" strokeOpacity="0.06" />
        <circle cx="600" cy="600" r="310" stroke="#7ea3d1" strokeOpacity="0.34" strokeWidth="1.5" />
        <circle cx="600" cy="600" r="316" stroke="#f5f7fb" strokeOpacity="0.05" />
        <circle cx="600" cy="600" r="390" stroke="#f5f7fb" strokeOpacity="0.06" />
        <circle cx="600" cy="600" r="470" stroke="#f5f7fb" strokeOpacity="0.13" strokeDasharray="1.5 11" strokeLinecap="round" />
        <circle cx="600" cy="600" r="550" stroke="#f5f7fb" strokeOpacity="0.05" />
      </svg>
    </div>
  );
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${instrument.variable} ${jetbrains.variable} antialiased`}>
      <body className="relative flex min-h-screen flex-col overflow-x-hidden">
        <FieldRings />
        <Providers>
          <Header />
          <main className="relative z-10 mx-auto w-full max-w-[1160px] flex-1 px-4 pb-20 pt-3 sm:px-6 lg:pt-2 lg:pb-3 compact:py-1">{children}</main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
