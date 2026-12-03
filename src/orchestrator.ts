// Orchestrator — hand-written state machine for one SAKSI job.
// Written 2026-12-03. Pipeline: retrieve → extract → attack → judge.
// No agent framework. Each step is timed, persisted to the JSON job store,
// and broadcast to SSE listeners so the UI shows live per-agent progress.
//
// GROUNDING RULE (enforced in code, not just in the Judge prompt):
// after the Judge returns, any verdict claim whose evidenceIds do not
// resolve to real Evidence is MOVED to droppedClaims. If no grounded claim
// remains, the overall verdict becomes BELUM TERBUKTI.

import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runRetriever } from "./agents/retriever";
import { runExtractor } from "./agents/extractor";
import { runSkeptic } from "./agents/skeptic";
import { runJudge } from "./agents/judge";
import { saveJob } from "./jobstore";
import type { AgentName, Job, JobStep, StepStatus } from "./types";

export type JobEvent = { type: "step" | "done" | "error"; job: Job };

type Listener = (ev: JobEvent) => void;
const listeners = new Map<string, Set<Listener>>();

export function subscribe(jobId: string, fn: Listener): () => void {
  if (!listeners.has(jobId)) listeners.set(jobId, new Set());
  listeners.get(jobId)!.add(fn);
  return () => { listeners.get(jobId)?.delete(fn); };
}

function emit(job: Job, type: JobEvent["type"]): void {
  for (const fn of listeners.get(job.id) ?? []) {
    try { fn({ type, job }); } catch { /* listener errors must not kill the job */ }
  }
}

function detectLang(claim: string): "id" | "en" {
  // Strong Indonesian markers: any single one is enough — short claims
  // like "Jakarta adalah ibu kota Indonesia" contain only one marker word.
  const strong = ["adalah", "hoaks", "tidak", "yang", "dengan", "banjir", "buaya",
    "merdeka", "presiden", "pemerintah", "beredar", "viral", "katanya", "benarkah"];
  if (strong.some((w) => new RegExp(`\\b${w}\\b`, "i").test(claim))) return "id";
  const idWords = ["ini", "itu", "dan", "atau", "saat", "foto", "video", "di", "ke", "dari"];
  const hits = idWords.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(claim)).length;
  return hits >= 2 ? "id" : "en";
}

export function createJob(claim: string): Job {
  const steps: JobStep[] = (["retriever", "extractor", "skeptic", "judge"] as AgentName[]).map(
    (agent) => ({ agent, status: "pending" as StepStatus }),
  );
  return {
    id: randomUUID(),
    claim: claim.trim(),
    lang: detectLang(claim),
    createdAt: new Date().toISOString(),
    status: "running",
    steps,
    searchResults: [],
    evidence: [],
  };
}

function setStep(job: Job, agent: AgentName, patch: Partial<JobStep>): void {
  const step = job.steps.find((s) => s.agent === agent)!;
  Object.assign(step, patch);
  saveJob(job);
  emit(job, "step");
}

function groundingFilter(job: Job): void {
  const verdict = job.verdict;
  if (!verdict) return;
  const validIds = new Set(job.evidence.map((e) => e.id));
  const kept = [];
  for (const c of verdict.claims) {
    const grounded = c.evidenceIds.filter((id) => validIds.has(id));
    if (grounded.length > 0) {
      kept.push({ ...c, evidenceIds: grounded });
    } else {
      verdict.droppedClaims.push(c.text);
    }
  }
  verdict.claims = kept;
  if (kept.length === 0) {
    // No grounded claim survives: the verdict cannot stand on evidence.
    if (verdict.verdict !== "BELUM TERBUKTI") {
      verdict.droppedClaims.push(`Verdict ${verdict.verdict} dibatalkan: tidak ada klaim berbukti.`);
      verdict.verdict = "BELUM TERBUKTI";
      verdict.confidence = Math.min(verdict.confidence, 0.4);
    }
    verdict.reasoning +=
      " [SAKSI: semua klaim tanpa bukti dibuang otomatis oleh aturan grounding.]";
  }
}

const EVIDENCE_DIR = join(__dirname, "..", "evidence", "runs");

function saveRunRecord(job: Job): void {
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(join(EVIDENCE_DIR, `${job.id}.json`), JSON.stringify(job, null, 2), "utf8");
  } catch { /* run record is best-effort */ }
}

export async function runJob(job: Job): Promise<Job> {
  const t0 = Date.now();
  try {
    // 1 — Retriever
    setStep(job, "retriever", { status: "running", startedAt: new Date().toISOString() });
    const { results, queries } = await runRetriever(job.claim, job.lang);
    job.searchResults = results;
    setStep(job, "retriever", {
      status: "done", endedAt: new Date().toISOString(),
      ms: Date.now() - t0,
      summary: `${results.length} sumber dari ${queries.length} query (${queries.join(" | ")})`,
    });

    // 2 — Extractor
    const t1 = Date.now();
    setStep(job, "extractor", { status: "running", startedAt: new Date().toISOString() });
    const ext = await runExtractor(job.claim, results);
    job.evidence = ext.evidence;
    setStep(job, "extractor", {
      status: "done", endedAt: new Date().toISOString(), ms: Date.now() - t1,
      summary: `${ext.evidence.length} bukti (${ext.fetched} fetch OK, ${ext.blocked} diblokir, ${ext.snippetFallback} fallback snippet; lane ${ext.lanes.join("/") || "-"})`,
    });

    // 3 — Skeptic
    const t2 = Date.now();
    setStep(job, "skeptic", { status: "running", startedAt: new Date().toISOString() });
    const skepticOut = await runSkeptic(job.claim, job.evidence, job.lang);
    job.skeptic = skepticOut;
    setStep(job, "skeptic", {
      status: "done", endedAt: new Date().toISOString(), ms: Date.now() - t2,
      summary: `${skepticOut.challenges.length} serangan, ${skepticOut.alternativeExplanations.length} penjelasan alternatif (lane ${skepticOut.lane})`,
    });

    // 4 — Judge (+ code-level grounding filter)
    const t3 = Date.now();
    setStep(job, "judge", { status: "running", startedAt: new Date().toISOString() });
    const judgeOut = await runJudge(job.claim, job.evidence, job.skeptic, job.lang);
    job.verdict = judgeOut;
    groundingFilter(job);
    setStep(job, "judge", {
      status: "done", endedAt: new Date().toISOString(), ms: Date.now() - t3,
      summary: `Verdict: ${job.verdict.verdict} (keyakinan ${(job.verdict.confidence * 100).toFixed(0)}%, ${job.verdict.claims.length} klaim berbukti, ${job.verdict.droppedClaims.length} dibuang; lane ${judgeOut.lane}${judgeOut.retried ? ", retry output kosong" : ""})`,
    });

    job.status = "done";
  } catch (e) {
    job.status = "failed";
    job.error = e instanceof Error ? e.message : String(e);
    const running = job.steps.find((s) => s.status === "running");
    if (running) {
      running.status = "failed";
      running.endedAt = new Date().toISOString();
      running.error = job.error;
    }
  }
  saveJob(job);
  saveRunRecord(job);
  emit(job, job.status === "done" ? "done" : "error");
  return job;
}
