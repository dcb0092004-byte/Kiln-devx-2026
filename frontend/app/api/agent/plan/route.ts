import { generateIntent, hasDeepSeek } from "@/agent/server";
import { localIntent, planMessage, validateIntent, validateProposal } from "@/lib/agent";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const requested = validateIntent(body);
  const message = requested ? planMessage(body) : typeof body?.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 500) return Response.json({ error: "INVALID_REQUEST" }, { status: 400 });
  try {
    const provider = hasDeepSeek() ? "deepseek-harness" : "local";
    const raw = provider === "local" ? localIntent(message) : await generateIntent(message);
    const intent = requested ?? validateIntent(raw);
    const proposal = provider === "local" ? undefined : validateProposal(raw);
    if (!intent || (provider !== "local" && !proposal)) return Response.json({ error: "INVALID_INTENT" }, { status: 422 });
    return Response.json({ provider, intent, proposal });
  } catch {
    return Response.json({ error: "AGENT_UNAVAILABLE" }, { status: 502 });
  }
}
