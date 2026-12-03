// Retrieval via TinyFish MCP (the ONLY retrieval lane — Tavily has no key).
// Written 2026-12-03. Search + fetch go through the connector helper CLI,
// which resolves the credential from the Secure Vault. No key in code/logs.
//
// IMPORTANT: the helper's `search`/`fetch` subcommands print the tool text
// TRUNCATED to 8000 chars, which cuts the JSON mid-string and breaks
// parsing. We therefore use `call-tool` (full, untruncated MCP result) and
// parse the nested JSON in content[0].text.

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SearchResult } from "./types";

const HOME = process.env.HOME ?? "/home/hatch";
const HELPER = `${HOME}/workspace/custom-connectors/custom.tinyfish/bin/tinyfish.py`;

function runHelper(args: string[], timeoutMs = 90_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", [HELPER, ...args], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`tinyfish ${args[0]}: timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`tinyfish spawn failed: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`tinyfish ${args[0]}: exit ${code}: ${(err || out).slice(0, 500)}`));
        return;
      }
      resolve(out);
    });
  });
}

/** Call an allowlisted MCP tool via the helper and return the inner JSON payload. */
async function callTool<T>(name: string, args: Record<string, unknown>, timeoutMs = 120_000): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "saksi-tf-"));
  const argsFile = join(dir, "args.json");
  try {
    writeFileSync(argsFile, JSON.stringify(args), "utf8");
    const out = await runHelper(["call-tool", "--name", name, "--arguments-file", argsFile], timeoutMs);
    const outer = JSON.parse(out) as {
      content?: Array<{ type?: string; text?: string }>;
      isError?: boolean;
    };
    if (outer.isError) throw new Error(`tinyfish ${name}: MCP error`);
    const text = (outer.content ?? []).map((b) => b.text ?? "").join("\n");
    return JSON.parse(text) as T;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function tinyfishSearch(query: string): Promise<SearchResult[]> {
  const parsed = await callTool<{
    results?: Array<{
      title?: string; url?: string; snippet?: string; site_name?: string; date?: string;
    }>;
  }>("search", { query, purpose: "SAKSI fact-check retrieval" }, 90_000);
  return (parsed.results ?? []).map((r) => ({
    title: (r.title ?? "").replace(/^\[|\]$/g, "").trim(),
    url: r.url ?? "",
    snippet: (r.snippet ?? "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim(),
    siteName: r.site_name ?? "",
    date: r.date,
  })).filter((r) => r.url);
}

export interface FetchResult {
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  /** Non-empty when the fetch failed for this URL (e.g. "bot_blocked"). */
  errors: string[];
}

export async function tinyfishFetch(urls: string[]): Promise<FetchResult[]> {
  if (urls.length === 0) return [];
  const parsed = await callTool<{
    results?: Array<{
      url?: string; final_url?: string; title?: string; text?: string; errors?: string[];
    }>;
  }>("fetch_content", { urls }, 120_000);
  return (parsed.results ?? []).map((r) => ({
    url: r.url ?? "",
    finalUrl: r.final_url ?? r.url ?? "",
    title: r.title ?? "",
    text: r.text ?? "",
    errors: r.errors ?? [],
  }));
}
