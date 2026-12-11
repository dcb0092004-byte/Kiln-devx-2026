import { NextResponse } from "next/server";
import { intentSchema } from "../../../../src/agent/intent";
import { evaluatePreview } from "../../../../src/smart-wallet/demo-transaction";
import { planWallet, previewBalance, previewRules } from "../../../../src/smart-wallet/plan";
import { protectionPlan } from "../../../../src/smart-wallet/protection";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const input = intentSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Generate a valid plan first." }, { status: 400 });
  try {
    const plan = planWallet(input.data, previewRules, previewBalance);
    const simulated = protectionPlan(plan);
    const preview = await evaluatePreview({
      ...plan,
      walletBalance: plan.walletAfter,
      collateralLovelace: simulated.topUpLovelace,
      walletAfter: simulated.reserveAfter,
      feeLovelace: "0",
    });
    return NextResponse.json({ ...simulated, evaluated: preview.evaluated });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The protection preview failed." }, { status: 422 });
  }
}
