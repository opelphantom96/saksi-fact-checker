// Free model lanes for SAKSI — written 2026-12-03, lanes refreshed 2026-12-31.
// Every lane is invoked through the connector helper CLIs (they resolve the
// credential from the Secure Vault via dynamic_credentials). No key ever
// appears in code, env, or logs.
//
// Lanes (only free + verified alive):
//   freemodel  FreeModel deepseek-v4.1-flash-1017 (Judge + Extractor, primary;
//              same DeepSeek-V4.1-Flash family as the old TokenLab lane,
//              re-verified alive 2026-12-31: extractor 5.6s, judge 3/4)
//   cloudflare Cloudflare Workers AI GLM-4.7-Flash (backup)
//   cohere     Cohere command-r7b-12-2024   (backup)
//   upstage    Upstage solar-mini4           (Skeptic primary, backup elsewhere)
// DEAD — never call: TokenLab (access expired 2026-12-18), Samp Team,
// GitHub Models, SambaNova. Z.ai GLM-4.7-Flash was overloaded (error 1305,
// 4/5 calls) on 2026-12-31, so it is not a primary lane.

import { spawn } from "node:child_process";

const HOME = process.env.HOME ?? "/home/hatch";
const BIN = `${HOME}/workspace/custom-connectors`;

export type Lane = "freemodel" | "cloudflare" | "cohere" | "upstage";

interface LaneSpec {
  helper: string;
  args: (maxTokens: number, temperature: number) => string[];
  /** Timeout in ms. */
  timeoutMs: number;
}

const LANES: Record<Lane, LaneSpec> = {
  freemodel: {
    helper: `${BIN}/custom.freemodel/bin/freemodel.py`,
    args: (maxTokens, temperature) => [
      "chat",
      "--model", "deepseek-v4.1-flash-1017",
      "--max-tokens", String(maxTokens),
      "--temperature", String(temperature),
    ],
    timeoutMs: 180_000,
  },
  cloudflare: {
    helper: `${BIN}/custom.cloudflare/bin/workers-ai.py`,
    args: (maxTokens, temperature) => [
      "chat",
      "--model", "@cf/zai-org/glm-4.7-flash",
      // GLM reasons first: 512 tokens can be eaten by reasoning and return
      // empty text. Never call it with < 1024.
      "--max-tokens", String(Math.max(maxTokens, 1024)),
      "--temperature", String(temperature),
    ],
    timeoutMs: 180_000,
  },
  cohere: {
    helper: `${BIN}/custom.cohere/bin/cohere.py`,
    args: (maxTokens, temperature) => [
      "chat",
      "--model", "command-r7b-12-2024",
      "--max-tokens", String(maxTokens),
      "--temperature", String(temperature),
    ],
    timeoutMs: 120_000,
  },
  upstage: {
    helper: `${BIN}/custom.upstage/bin/upstage.py`,
    args: (maxTokens, temperature) => [
      "chat",
      "--model", "solar-mini4",
      "--max-tokens", String(maxTokens),
      "--temperature", String(temperature),
    ],
    timeoutMs: 120_000,
  },
};

export interface ModelResult {
  lane: Lane;
  text: string;
  ms: number;
  raw: unknown;
}

function runOnce(
  lane: Lane,
  system: string,
  prompt: string,
  maxTokens: number,
  temperature: number,
): Promise<ModelResult> {
  const spec = LANES[lane];
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const args = [...spec.args(maxTokens, temperature)];
    if (system) args.push("--system", system);
    const child = spawn("python3", [spec.helper, ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`${lane}: timeout after ${spec.timeoutMs}ms`));
    }, spec.timeoutMs);
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`${lane}: spawn failed: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`${lane}: exit ${code}: ${err.slice(0, 500) || out.slice(0, 500)}`));
        return;
      }
      try {
        const parsed = JSON.parse(out) as { text?: string };
        const text = (parsed.text ?? "").trim();
        if (!text) {
          reject(new Error(`${lane}: empty reply text (reasoning may have eaten the budget)`));
          return;
        }
        resolve({ lane, text, ms: Date.now() - started, raw: parsed });
      } catch {
        reject(new Error(`${lane}: unparsable helper output: ${out.slice(0, 300)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

/**
 * Call a lane, falling back through the given chain on any failure.
 * Returns the first successful result. Throws if every lane fails.
 */
export async function callModel(
  lanes: Lane[],
  system: string,
  prompt: string,
  maxTokens = 1024,
  temperature = 0.2,
): Promise<ModelResult> {
  const errors: string[] = [];
  for (const lane of lanes) {
    try {
      return await runOnce(lane, system, prompt, maxTokens, temperature);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(`all model lanes failed: ${errors.join(" | ")}`);
}

/** Extract the first {...} JSON object from model text (models add prose around JSON). */
export function extractJson<T>(text: string): T {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`no JSON object in model reply: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text.slice(start, end + 1)) as T;
}
