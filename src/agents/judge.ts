// Judge — agent 4 of 4. Written 2026-12-03.
// Decides BENAR / SALAH / BELUM TERBUKTI from the evidence and the Skeptic's
// challenges. The GROUNDING RULE lives here and is enforced twice:
//   1. the prompt forbids verdict claims without evidence ids, and
//   2. the orchestrator's code filter drops any claim whose evidence ids do
//      not resolve to real Evidence (see orchestrator.ts).
// A verdict with zero grounded claims becomes BELUM TERBUKTI.

import { callModel, extractJson } from "../models";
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

export async function runJudge(
  claim: string,
  evidence: Evidence[],
  skeptic: SkepticOutput,
  lang: "id" | "en",
): Promise<JudgeOutput> {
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
  const res = await callModel(
    ["tokenlab", "cohere", "upstage"],
    lang === "id" ? SYSTEM_ID : SYSTEM_EN,
    prompt, 1024, 0.1,
  );
  const parsed = extractJson<{
    verdict?: string; confidence?: number; reasoning?: string;
    claims?: Array<{ text?: string; verdict?: string; evidenceIds?: string[] }>;
    droppedClaims?: string[];
  }>(res.text);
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
