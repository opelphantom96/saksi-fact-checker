// SAKSI HTTP server — written 2026-12-03. No framework, plain node:http.
//   GET  /                     → UI (public/index.html)
//   POST /api/jobs {claim}     → create + run a fact-check job (async)
//   GET  /api/jobs             → list jobs
//   GET  /api/jobs/:id         → job JSON
//   GET  /api/jobs/:id/events  → SSE live per-agent progress

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createJob, runJob, subscribe } from "./orchestrator";
import { getJob, listJobs, saveJob } from "./jobstore";

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_DIR = join(__dirname, "..", "public");

const AGENT_LABELS: Record<string, string> = {
  retriever: "1 · Retriever — mencari sumber",
  extractor: "2 · Extractor — mengambil bukti",
  skeptic: "3 · Skeptic — menyerang klaim",
  judge: "4 · Judge — memberi verdict",
};

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (d) => {
      body += d.toString();
      if (body.length > 200_000) reject(new Error("body too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const path = url.pathname;

  try {
    if (req.method === "GET" && path === "/") {
      const html = readFileSync(join(PUBLIC_DIR, "index.html"), "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.method === "POST" && path === "/api/jobs") {
      const body = JSON.parse(await readBody(req)) as { claim?: string };
      const claim = (body.claim ?? "").trim();
      if (!claim || claim.length < 5) {
        sendJson(res, 400, { error: "claim terlalu pendek (minimal 5 karakter)" });
        return;
      }
      const job = createJob(claim);
      saveJob(job);
      // Run async — the client follows progress over SSE.
      void runJob(job);
      sendJson(res, 202, { id: job.id, status: job.status });
      return;
    }

    if (req.method === "GET" && path === "/api/jobs") {
      sendJson(res, 200, listJobs().map((j) => ({
        id: j.id, claim: j.claim, status: j.status,
        createdAt: j.createdAt, verdict: j.verdict?.verdict,
      })));
      return;
    }

    const jobMatch = path.match(/^\/api\/jobs\/([^/]+)(\/events)?$/);
    if (jobMatch) {
      const job = getJob(jobMatch[1]);
      if (!job) { sendJson(res, 404, { error: "job tidak ditemukan" }); return; }
      if (req.method === "GET" && jobMatch[2] === "/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        const send = (ev: { type: string; job: unknown }) => {
          res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev.job)}\n\n`);
        };
        // Send current state immediately so the UI never waits blind.
        send({ type: "step", job });
        const unsub = subscribe(job.id, send);
        req.on("close", () => { unsub(); });
        return;
      }
      if (req.method === "GET") {
        sendJson(res, 200, job);
        return;
      }
    }

    if (req.method === "GET" && path === "/api/health") {
      sendJson(res, 200, { ok: true, agents: AGENT_LABELS });
      return;
    }

    sendJson(res, 404, { error: "not found" });
  } catch (e) {
    sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
});

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`SAKSI berjalan di http://localhost:${PORT}`);
  // eslint-disable-next-line no-console
  console.log(`UI: http://localhost:${PORT}/  |  API: POST /api/jobs {claim}`);
});

export { server };
