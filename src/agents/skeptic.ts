// Skeptic — agent 3 of 4. Written 2026-12-03.
// Attacks the claim against the gathered evidence: finds weak points,
// alternative explanations, and missing evidence. Runs on a DIFFERENT
// model family (Cloudflare GLM) from the Judge (TokenLab DeepSeek) so the
// challenge is an independent check, not the same model agreeing with itself.

import { callModel, extractJson } from "../models";
import type { Evidence, SkepticOutput } from "../types";

export async function runSkeptic(
  claim: string,
  evidence: Evidence[],
  lang: "id" | "en",
): Promise<SkepticOutput> {
  const evText = evidence.length === 0
    ? "(tidak ada bukti yang ditemukan)"
    : evidence.map((e, i) => `[${e.id}] ${e.title} — ${e.url}\nKutipan: "${e.quote}"`).join("\n\n");

  const system = lang === "id"
    ? "Kamu adalah Skeptic SAKSI, seorang pemeriksa fakta yang skeptis. " +
      "Tugasmu MENYERANG klaim: cari kelemahan, celah, penjelasan alternatif, dan bukti yang hilang. " +
      "Jangan membela klaim. Jawab HANYA dengan JSON: " +
      "{\"challenges\": [{\"point\": \"...\", \"severity\": \"rendah|sedang|tinggi\"}], " +
      "\"alternativeExplanations\": [\"...\"], \"missingEvidence\": [\"...\"]}. " +
      "Tulis dalam Bahasa Indonesia."
    : "You are SAKSI's Skeptic, a skeptical fact-checker. Attack the claim: find weaknesses, " +
      "alternative explanations, and missing evidence. Do not defend the claim. " +
      "Reply ONLY with JSON: {\"challenges\": [{\"point\": \"...\", \"severity\": \"low|medium|high\"}], " +
      "\"alternativeExplanations\": [\"...\"], \"missingEvidence\": [\"...\"]}.";
  const prompt = `Klaim yang diperiksa: ${claim}\n\nBukti yang dikumpulkan:\n${evText}\n\nSerang klaim ini.`;

  const res = await callModel(["cloudflare", "tokenlab", "cohere"], system, prompt, 1024, 0.3);
  const parsed = extractJson<SkepticOutput>(res.text);
  const norm = (s: string): "rendah" | "sedang" | "tinggi" => {
    const v = s.toLowerCase();
    if (v.includes("tinggi") || v.includes("high")) return "tinggi";
    if (v.includes("rendah") || v.includes("low")) return "rendah";
    return "sedang";
  };
  return {
    challenges: (parsed.challenges ?? []).map((c) => ({
      point: c.point ?? "",
      severity: norm(c.severity ?? "sedang"),
    })).filter((c) => c.point),
    alternativeExplanations: parsed.alternativeExplanations ?? [],
    missingEvidence: parsed.missingEvidence ?? [],
  };
}
