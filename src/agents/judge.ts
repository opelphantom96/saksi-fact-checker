// Judge — agent 4 of 4. Written 2026-12-03.
// Decides BENAR / SALAH / BELUM TERBUKTI from the evidence and the Skeptic's
// challenges. The GROUNDING RULE lives here and is enforced twice:
//   1. the prompt forbids verdict claims without evidence ids, and
//   2. the orchestrator's code filter drops any claim whose evidence ids do
//      not resolve to real Evidence (see orchestrator.ts).
// A verdict with zero grounded claims becomes BELUM TERBUKTI.
//
// Day 2: one robustness fix, no prompt/logic change. Baseline re-run
// 4 Des showed a real failure mode: the Judge returned verdict SALAH with
// an EMPTY claims array (4.4s call — a fast fallback lane), so the
// grounding filter voided a correct verdict and the job came out
// BELUM TERBUKTI. A verdict without any structured claim is degenerate
// output, so the Judge now re-asks once in that case only; the retry
// replaces the first result only if it carries >= 1 claim. The grounding
// filter still applies to whatever is returned.

import { callModel, extractJson, type Lane } from "../models";
import type { Evidence, JudgeOutput, SkepticOutput, VerdictLabel } from "../types";

const SYSTEM_ID =
  "Kamu adalah Judge SAKSI, pemeriksa fakta senior. " +
  "Putuskan apakah klaim BENAR, SALAH, atau BELUM TERBUKTI berdasarkan HANYA pada bukti yang diberikan " +
  "dan serangan Skeptic. Jangan memakai pengetahuanmu sendiri sebagai bukti. " +
  "Setiap klaim dalam verdict WAJIB mencantumkan evidenceIds yang merujuk ke bukti yang benar-benar ada; " +
  "klaim tanpa bukti HARUS dibuang (masukkan ke droppedClaims). " +
  "Jika bukti tidak cukup untuk memutuskan, verdict adalah BELUM TERBUKTI. " +
  "Jawab HANYA dengan JSON: {\"verdict\": \"BENAR|SALAH|BELUM TERBUKTI\", \"confidence\": 0.0-1.0, " +
  "\"reasoning\": \"...\", \"claims\": [{\"text\": \"...\", \"verdict\": \"BENAR|SALAH|BELUM TERBUKTI\", " +
  "\"evidenceIds\": [\"ev-1\"]}], \"droppedClaims\": [\"...\"]}. Tulis dalam Bahasa Indonesia.";

const SYSTEM_EN =
  "You are SAKSI's Judge, a senior fact-checker. Decide whether the claim is TRUE, FALSE, or " +
  "UNVERIFIED using ONLY the provided evidence and the Skeptic's challenges. Do not use your own " +
  "knowledge as evidence. Every claim in the verdict MUST cite evidenceIds that point to real " +
  "evidence; claims without evidence MUST be dropped (list them in droppedClaims). " +
  "If the evidence is insufficient, the verdict is UNVERIFIED. " +
  "Reply ONLY with JSON: {\"verdict\": \"TRUE|FALSE|UNVERIFIED\", \"confidence\": 0.0-1.0, " +
  "\"reasoning\": \"...\", \"claims\": [{\"text\": \"...\", \"verdict\": \"TRUE|FALSE|UNVERIFIED\", " +
  "\"evidenceIds\": [\"ev-1\"]}], \"droppedClaims\": [\"...\"]}. Write in English.";

function normalizeVerdict(v: string): VerdictLabel {
  const s = v.toUpperCase();
  if (s === "BENAR" || s === "TRUE") return "BENAR";
  if (s === "SALAH" || s === "FALSE") return "SALAH";
  return "BELUM TERBUKTI";
}

interface RawJudge {
  verdict?: string; confidence?: number; reasoning?: string;
  claims?: Array<{ text?: string; verdict?: string; evidenceIds?: string[] }>;
  droppedClaims?: string[];
}

async function callJudgeOnce(
  system: string,
  prompt: string,
): Promise<{ parsed: RawJudge; lane: Lane }> {
  const res = await callModel(
    ["freemodel", "cohere", "upstage"],
    system,
    prompt, 1024, 0.1,
  );
  return { parsed: extractJson<RawJudge>(res.text), lane: res.lane };
}

function toJudgeOutput(parsed: RawJudge): JudgeOutput {
  return {
    verdict: normalizeVerdict(parsed.verdict ?? "BELUM TERBUKTI"),
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.5) || 0.5)),
    reasoning: parsed.reasoning ?? "",
    claims: (parsed.claims ?? []).map((c) => ({
      text: c.text ?? "",
      verdict: normalizeVerdict(c.verdict ?? "BELUM TERBUKTI"),
      evidenceIds: c.evidenceIds ?? [],
    })).filter((c) => c.text),
    droppedClaims: parsed.droppedClaims ?? [],
  };
}

export async function runJudge(
  claim: string,
  evidence: Evidence[],
  skeptic: SkepticOutput,
  lang: "id" | "en",
): Promise<JudgeOutput & { lane: Lane; retried: boolean }> {
  const evText = evidence.length === 0
    ? "(tidak ada bukti yang ditemukan)"
    : evidence.map((e) => `[${e.id}] ${e.title} — ${e.url}\nKutipan: "${e.quote}"`).join("\n\n");
  const skText = skeptic.challenges.length === 0 && skeptic.alternativeExplanations.length === 0
    ? "(Skeptic tidak menemukan kelemahan)"
    : [
        ...skeptic.challenges.map((c) => `- [${c.severity}] ${c.point}`),
        ...skeptic.alternativeExplanations.map((a) => `- Penjelasan alternatif: ${a}`),
        ...skeptic.missingEvidence.map((m) => `- Bukti yang hilang: ${m}`),
      ].join("\n");

  const prompt =
    `Klaim: ${claim}\n\nBukti:\n${evText}\n\nSerangan Skeptic:\n${skText}\n\nBeri verdict.`;
  const system = lang === "id" ? SYSTEM_ID : SYSTEM_EN;
  const first = await callJudgeOnce(system, prompt);
  let parsed = first.parsed;
  let lane = first.lane;
  let retried = false;
  // Degenerate output only: a decisive verdict with zero structured claims
  // cannot survive the grounding filter (it becomes BELUM TERBUKTI even
  // when the reasoning itself argues the opposite). Re-ask once; keep the
  // retry only if it actually carries claims.
  if (normalizeVerdict(parsed.verdict ?? "BELUM TERBUKTI") !== "BELUM TERBUKTI"
    && (parsed.claims ?? []).length === 0) {
    retried = true;
    const second = await callJudgeOnce(system, prompt);
    if ((second.parsed.claims ?? []).length > 0) {
      parsed = second.parsed;
      lane = second.lane;
    }
  }
  return { ...toJudgeOutput(parsed), lane, retried };
}
