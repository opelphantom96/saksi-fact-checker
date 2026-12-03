#!/usr/bin/env node
// Day 3 validation: 3 claims through the local API, sequential.
// Writes one JSON line per finished job to day3-tests.jsonl.
import fs from "node:fs";
const BASE = "http://localhost:3000";
const CLAIMS = [
  { tag: "day3-hoax", claim: "Bumi itu datar" },
  { tag: "day3-true", claim: "Sukarno adalah presiden pertama Indonesia" },
  { tag: "day3-dropped", claim: "Minum air rebusan daun sirih bisa menyembuhkan diabetes" },
];
async function post(claim) {
  const r = await fetch(`${BASE}/api/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ claim }),
  });
  if (!r.ok) throw new Error(`POST ${r.status}: ${await r.text()}`);
  return r.json();
}
async function poll(id, timeoutMs = 420_000) {
  const t0 = Date.now();
  for (;;) {
    const r = await fetch(`${BASE}/api/jobs/${id}`);
    const job = await r.json();
    if (job.status === "done" || job.status === "failed") return job;
    if (Date.now() - t0 > timeoutMs) throw new Error("poll timeout");
    await new Promise((r2) => setTimeout(r2, 3000));
  }
}
(async () => {
  const out = fs.createWriteStream("day3-tests.jsonl", { flags: "w" });
  for (const c of CLAIMS) {
    const t0 = Date.now();
    try {
      const created = await post(c.claim);
      const job = await poll(created.id);
      const total = ((Date.now() - t0) / 1000).toFixed(1);
      const rec = {
        tag: c.tag, claim: c.claim, id: job.id, status: job.status,
        totalSec: Number(total),
        verdict: job.verdict?.verdict ?? null,
        confidence: job.verdict?.confidence ?? null,
        groundedClaims: job.verdict?.claims?.length ?? 0,
        droppedClaims: job.verdict?.droppedClaims ?? [],
        evidence: (job.evidence || []).length,
        steps: (job.steps || []).map((s) => ({ agent: s.agent, status: s.status, ms: s.ms, summary: s.summary, error: s.error })),
        error: job.error ?? null,
      };
      out.write(JSON.stringify(rec) + "\n");
      console.log(`${c.tag}: ${rec.verdict ?? rec.status} (${total}s, ${rec.groundedClaims} klaim berbukti, ${rec.droppedClaims.length} dibuang)`);
    } catch (e) {
      const rec = { tag: c.tag, claim: c.claim, status: "test-error", error: String(e) };
      out.write(JSON.stringify(rec) + "\n");
      console.log(`${c.tag}: TEST-ERROR ${e}`);
    }
  }
  out.end();
  console.log("DONE");
})();
