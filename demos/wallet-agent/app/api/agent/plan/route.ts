import { NextResponse } from "next/server";
import { generateIntent, hasDeepSeek } from "../../../../src/agent/server";
import { previewIntent, requestSchema } from "../../../../src/agent/intent";
import { planWallet, previewBalance, previewRules } from "../../../../src/smart-wallet/plan";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Enter a borrow request of up to 500 characters." }, { status: 400 });
  const provider = hasDeepSeek() ? "deepseek-harness" : "preview";
  let intent;
  try {
    intent = provider === "deepseek-harness" ? await generateIntent(input.data.message) : previewIntent(input.data.message);
  } catch (error) {
    const invalid = error instanceof Error && error.name === "ZodError";
    return NextResponse.json({
      error: invalid ? "Specify a borrow amount in USDC, for example “Borrow 25 USDC on Sepolia.”" : "The planning service is unavailable. Try again.",
    }, { status: invalid ? 422 : 502 });
  }
  try {
    return NextResponse.json({ provider, plan: planWallet(intent, previewRules, previewBalance) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The plan could not be calculated." }, { status: 422 });
  }
}
