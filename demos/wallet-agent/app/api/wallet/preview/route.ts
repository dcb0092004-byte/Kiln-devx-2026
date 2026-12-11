import { NextResponse } from "next/server";
import { z } from "zod";
import { evaluatePreview } from "../../../../src/smart-wallet/demo-transaction";
import { planWallet, previewBalance, previewRules } from "../../../../src/smart-wallet/plan";

export const runtime = "nodejs";

const requestSchema = z.object({
  borrowUsdc: z.string().regex(/^\d{1,6}(?:\.\d{1,6})?$/),
  receiveChain: z.enum(["ethereum-sepolia", "cardano-preprod"]),
}).strict();

export async function POST(request: Request) {
  const input = requestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Generate a valid plan first." }, { status: 400 });
  try {
    return NextResponse.json(await evaluatePreview(planWallet(input.data, previewRules, previewBalance)));
  } catch {
    return NextResponse.json({ error: "The sample transaction could not be evaluated. Try a smaller amount." }, { status: 422 });
  }
}
