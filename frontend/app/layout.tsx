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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${instrument.variable} ${jetbrains.variable} antialiased`}>
      <body className="flex min-h-screen flex-col">
        <Providers>
          <Header />
          <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 px-5 pb-10 pt-4">{children}</main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
