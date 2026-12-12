# Three-minute demo (L11)

The path follows section 12 of the dev plan. Each step lists what to say, what to click, and what the screen should show. Times add up to about three minutes.

To demonstrate one-signature Smart Wallet funding and automatic liquidation protection, follow the [Preprod browser flow](auto-top-up.md#browser-flow).

Two ways to run it:

- **Simulated** (the deployed site, or `just solver-mock` and `just frontend`): use the demo wallet. The lock takes 2 seconds and nothing is signed; the three stages complete about 15 seconds after the order is created.
- **Real** (after D5 and the real Solver): connect Lace or Eternl on Preprod. Lock, borrow and delivery take minutes each, so run the order before the talk and show its Progress page.

Before you start: open the site a minute early (the free Solver may be asleep), switch the page to English, and in a real run check the wallet is on Preprod with tADA.

## 1. Connect (15 s)

Click **Connect wallet**. Pick Lace (real) or **Try with a demo wallet** (simulated).

> "Kiln lets a Cardano holder borrow dollars without selling their ADA. I connect a Cardano wallet on the Preprod testnet."

On screen: the header shows the wallet's short address. In the simulated run, a **Demo** tag next to it.

## 2. Intent (20 s)

Type **25** in Amount, keep **Flexible**, click **Compare markets**.

> "I want 25 USDC. Kiln shows straight away that I'll lock 250 tADA: loans are capped at 25% of the collateral's value."

On screen: "You will lock 250 tADA" and the line about the simulated price of $0.40 per ADA.

## 3. Compare (20 s)

Click **Sort by APR**, select **Aave V3, Ethereum Sepolia**, click **Review the risk**.

> "Kiln compares lending markets across chains. Aave on Sepolia is live testnet data; Liqwid shows Cardano mainnet rates for reference. The rate I pay is the market rate plus a 2% spread."

On screen: the Aave row tagged **Live (Sepolia)**, Liqwid rows tagged **Mainnet reference**, Morpho and Compound **Coming soon**.

## 4. Risk (25 s)

Point at the liquidation price and the drop, tick **I understand the liquidation conditions**, click **Review and confirm**.

> "Before anything is signed, Kiln shows the price at which the position can be liquidated: ADA would have to fall about 61%. Cross-chain delivery can be slow, and on testnet the price is simulated."

On screen: liquidation price $0.1538, drop to liquidation 61.5%, health factor 2.60 on the gauge. The button stays disabled until the box is ticked.

## 5. Review (35 s)

Keep **USDCx** on Cardano preprod (or choose **USDC** and paste a Sepolia address). Click **Confirm**, read the address in the dialog, tick **I have checked the address and asset**, click **Lock and sign**. In a real run, sign in the wallet.

> "Here is the full cost: the APR, a 0.15% origination fee with a 60-cent minimum, and the collateral. Kiln asks me to check the receiving address and asset once more, because cross-chain transfers can't be reversed. Signing locks the tADA in the Kiln contract and mints a receipt token for the order."

On screen: the fee breakdown, then the dialog with the address in large type.

## 6. Progress (45 s)

Wait on the Progress page. Open the transaction links when they appear.

> "The Solver watches the Cardano lock, checks the on-chain commitment matches my terms, borrows USDC on Aave Sepolia, and delivers it: as USDCx on Cardano through Circle xReserve, or as USDC on Sepolia. Every stage links to its transaction."

On screen: **Lock collateral**, **Borrow on Aave** and **Deliver funds** turn **Confirmed** in turn, each with a Cardanoscan or Etherscan link, then "Your order is complete."

## 7. Positions (20 s)

Click **View positions**.

> "The position shows my collateral, the loan and its health. Repayment is simulated in this hackathon version. If the Solver never delivers, the contract lets me refund my tADA after the deadline, even while the protocol is paused."

On screen: a card with 250 tADA, $25.00 USDC, health factor 2.60 and a **Repay** button tagged **Simulated**.

## If something goes wrong

- **A slow first load**: the free Solver is waking up. Keep talking; the page waits up to 90 seconds for it.
- **Showing a failure on purpose** (simulated run): in Review, tick **Demo: make the delivery fail** under the summary (it appears only with the simulated lock), then confirm as usual. The mock Solver fails the delivery stage for that order with an explanation instead of a raw error.
- **Language**: the 中文 button in the header switches every page and error message to Chinese.
