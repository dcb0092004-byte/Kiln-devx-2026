import { bufferBounds } from "../lib/agent";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

export const hasDeepSeek = () => Boolean(process.env.DEEPSEEK_API_KEY);

export async function generateIntent(message: string) {
  const result = await new Promise<string>((resolveOutput, reject) => {
    const child = spawn(/* turbopackIgnore: true */ process.env.KILN_DSH_PYTHON || "python3", [resolve("agent/run.py")], {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: process.env.NODE_ENV,
        DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
        DEEPSEEK_BASE_URL: process.env.DEEPSEEK_BASE_URL,
        DSH_MODEL: process.env.DSH_MODEL,
      },
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 30_000,
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 16_384) {
        child.kill();
        reject(new Error("Agent response is too large"));
      }
    });
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => code === 0 ? resolveOutput(output) : reject(new Error("The planning agent failed")));
    child.stdin.end(JSON.stringify({ message, bufferBounds }));
  });
  return JSON.parse(result) as unknown;
}
