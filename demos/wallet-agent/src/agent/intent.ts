import { z } from "zod";

export const requestSchema = z.object({ message: z.string().trim().min(1).max(500) }).strict();
export const intentSchema = z.object({
  borrowUsdc: z.string().regex(/^\d{1,6}(?:\.\d{1,6})?$/),
  receiveChain: z.enum(["ethereum-sepolia", "cardano-preprod"]),
}).strict();
export type BorrowIntent = z.infer<typeof intentSchema>;

export function previewIntent(message: string): BorrowIntent {
  const amount = message.match(/(?:^|[^\d.\-])(\d+(?:\.\d+)?)\s*USDCx?\b/i)?.[1];
  return intentSchema.parse({
    borrowUsdc: amount,
    receiveChain: /cardano|preprod|usdcx/i.test(message) ? "cardano-preprod" : "ethereum-sepolia",
  });
}
