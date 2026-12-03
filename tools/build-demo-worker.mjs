#!/usr/bin/env node
// Build the Cloudflare Workers demo bundle for SAKSI (Day 3).
// Embeds selected REAL job records (evidence/runs/*.json) into the demo
// HTML template and emits worker/demo-worker.js — a single Worker script
// that serves the recorded demo (no live execution, honestly labelled).
// Usage: node tools/build-demo-worker.mjs [job-id ...]
// Default job set: Day-3 tests (if present) + best Day 1-2 records.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_IDS = [
  "1d93e643", // buaya hoax — SALAH 0.98, 4 klaim, 1 dibuang (Day 2 final)
  "73f5d8a0", // proklamasi — BENAR 0.90, 4 klaim, 2 dibuang (Day 2 final)
  "1b94731b", // Jakarta — BELUM TERBUKTI 0.50 (Day 2 final)
  "22bf20b4", // vaksin microchip — SALAH 0.95, 4 klaim, 2 dibuang
  "356dd222", // Eiffel — BENAR 0.97, 4 klaim, 2 dibuang
  "bc86d51b", // Jokowi presiden — SALAH 0.95, 4 klaim, 2 dibuang
];

function loadJob(id) {
  const dir = join(ROOT, "evidence", "runs");
  const match = readdirSync(dir).find((f) => f.startsWith(id) && f.endsWith(".json"));
  if (!match) return null;
  return JSON.parse(readFileSync(join(dir, match), "utf8"));
}

function main() {
  const argIds = process.argv.slice(2);
  // Day-3 test jobs (from day3-tests.jsonl) go first when present.
  const day3Ids = [];
  const logPath = join(ROOT, "day3-tests.jsonl");
  if (existsSync(logPath)) {
    for (const line of readFileSync(logPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        if (rec.id) day3Ids.push(rec.id.slice(0, 8));
      } catch { /* skip bad line */ }
    }
  }
  const ids = [...new Set([...day3Ids, ...argIds, ...DEFAULT_IDS])];
  const jobs = [];
  for (const id of ids) {
    const full = loadJob(id);
    if (!full) { console.log(`skip ${id}: no record`); continue; }
    if (full.status !== "done" || !full.verdict) { console.log(`skip ${id}: status ${full.status}`); continue; }
    // Trim to what the demo needs (keep full evidence + steps + skeptic).
    jobs.push({
      id: full.id, claim: full.claim, lang: full.lang, createdAt: full.createdAt,
      status: full.status, steps: full.steps, searchResults: full.searchResults,
      evidence: full.evidence, skeptic: full.skeptic, verdict: full.verdict,
    });
  }
  if (jobs.length === 0) { console.error("no jobs to embed"); process.exit(1); }
  const template = readFileSync(join(ROOT, "worker", "demo-template.html"), "utf8");
  const html = template.replace("__DEMO_JOBS_JSON__", JSON.stringify(jobs));
  const worker = `// SAKSI recorded demo — generated ${new Date().toISOString()} by tools/build-demo-worker.mjs.\n` +
    `// Serves REAL past job records (TinyFish retrieval + free model lanes).\n` +
    `// No live execution here: the Worker cannot run the TinyFish MCP helper\n` +
    `// or the model-lane CLIs. Live checking runs on the local Node server.\n` +
    `const HTML = ${JSON.stringify(html)};\n\n` +
    `export default {\n` +
    `  async fetch(request) {\n` +
    `    const url = new URL(request.url);\n` +
    `    if (url.pathname === "/api/demo-jobs") {\n` +
    `      return Response.json(JOBS_META);\n` +
    `    }\n` +
    `    return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8" } });\n` +
    `  },\n` +
    `};\n`;
  // JOBS_META is a small list endpoint; derive it from the embedded HTML data.
  const meta = jobs.map((j) => ({ id: j.id, claim: j.claim, status: j.status, createdAt: j.createdAt, verdict: j.verdict?.verdict }));
  const finalWorker = worker.replace(
    "const HTML = ",
    `const JOBS_META = ${JSON.stringify(meta)};\nconst HTML = `,
  );
  const outPath = join(ROOT, "worker", "demo-worker.js");
  writeFileSync(outPath, finalWorker, "utf8");
  const kb = (Buffer.byteLength(finalWorker, "utf8") / 1024).toFixed(1);
  console.log(`wrote ${outPath} (${kb} KB, ${jobs.length} jobs)`);
  for (const j of jobs) {
    console.log(`  ${j.id.slice(0, 8)} ${j.verdict.verdict} ${(j.verdict.confidence * 100).toFixed(0)}% | ${j.claim.slice(0, 60)}`);
  }
}
main();
