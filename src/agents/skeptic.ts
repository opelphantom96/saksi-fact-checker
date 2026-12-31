// Skeptic — agent 3 of 4. Written 2026-12-03.
// Attacks the claim against the gathered evidence: finds weak points,
// alternative explanations, and missing evidence. Runs on a DIFFERENT
// model family (Upstage solar-mini4, day 2 default) from the Judge
// (FreeModel DeepSeek) so the challenge is an independent check, not the
// same model agreeing with itself.
//
// Day 2: the lane chain is configurable via SAKSI_SKEPTIC_LANES
// (comma-separated, default "upstage,freemodel,cohere"). Lane probes
// 4 Des, same prompt, ~600 chars of output:
//   cloudflare GLM  38.5s — burns ~1100 of its 1024-token budget on
//     reasoning before answering; once returned EMPTY text at the 1024 cap.
//   tokenlab DeepSeek 5.7s (lane dead 2026-12-18; replaced 2026-12-31 by
//     FreeModel deepseek-v4.1-flash-1017, same family as the Judge,
//     fallback only).
//   cohere 2.9s — fast, but challenges are fragments/restatements and it
//     missed the IKN/Nusantara counter-argument on the Jakarta claim
//     (verdict flipped to BENAR 0.95; sharpened prompt helped the shape
//     but not the substance, and it hallucinated a 1999 capital move).
//   upstage solar-mini4 ~4.6s — 5 full-sentence challenges, names UU
//     No. 3/2022 + Nusantara explicitly; verdict preserved BELUM TERBUKTI.
// Upstage is the default primary (still a different family from the
// DeepSeek Judge, so the challenge stays independent); the A/B data is
// in DAY2-REPORT.md. If its $10 signup credit ever exhausts (402),
// the chain falls back to freemodel, then cohere.

import { callModel, extractJson, type Lane } from "../models";
import type { Evidence, SkepticOutput } from "../types";

function skepticLanes(): Lane[] {
  const raw = (process.env.SAKSI_SKEPTIC_LANES ?? "").trim();
  if (!raw) return ["upstage", "freemodel", "cohere"];
  const valid = new Set(["freemodel", "cloudflare", "cohere", "upstage"]);
  const lanes = raw.split(",").map((s) => s.trim()).filter((s) => valid.has(s)) as Lane[];
  return lanes.length > 0 ? lanes : ["upstage", "freemodel", "cohere"];
}

export async function runSkeptic(
  claim: string,
  evidence: Evidence[],
  lang: "id" | "en",
): Promise<SkepticOutput & { lane: Lane }> {
  const evText = evidence.length === 0
    ? "(tidak ada bukti yang ditemukan)"
    : evidence.map((e, i) => `[${e.id}] ${e.title} — ${e.url}\nKutipan: "${e.quote}"`).join("\n\n");

  const system = lang === "id"
    ? "Kamu adalah Skeptic SAKSI, seorang pemeriksa fakta yang skeptis. " +
      "Tugasmu MENYERANG klaim: cari kelemahan, celah, penjelasan alternatif, dan bukti yang hilang. " +
      "Jangan membela klaim. " +
      "Setiap challenge WAJIB berupa kalimat lengkap (minimal 20 kata) yang menjelaskan SATU kelemahan " +
      "spesifik beserta alasannya — jangan pernah mengulang klaim apa adanya. " +
      "Wajib periksa: (1) apakah ada perkembangan/aturan terbaru yang membuat klaim kedaluwarsa, " +
      "(2) apakah buktinya hanya historis dan tidak ada bukti terkini, " +
      "(3) apakah ada kontradiksi antar bukti. " +
      "Jawab HANYA dengan JSON: " +
      "{\"challenges\": [{\"point\": \"...\", \"severity\": \"rendah|sedang|tinggi\"}], " +
      "\"alternativeExplanations\": [\"...\"], \"missingEvidence\": [\"...\"]}. " +
      "Tulis dalam Bahasa Indonesia."
    : "You are SAKSI's Skeptic, a skeptical fact-checker. Attack the claim: find weaknesses, " +
      "alternative explanations, and missing evidence. Do not defend the claim. " +
      "Every challenge MUST be a complete sentence (at least 20 words) explaining ONE specific " +
      "weakness with its reason — never restate the claim as-is. " +
      "Always check: (1) whether any recent development or new rule makes the claim outdated, " +
      "(2) whether the evidence is only historical with no recent confirmation, " +
      "(3) whether the evidence contradicts itself. " +
      "Reply ONLY with JSON: {\"challenges\": [{\"point\": \"...\", \"severity\": \"low|medium|high\"}], " +
      "\"alternativeExplanations\": [\"...\"], \"missingEvidence\": [\"...\"]}.";
  const prompt = `Klaim yang diperiksa: ${claim}\n\nBukti yang dikumpulkan:\n${evText}\n\nSerang klaim ini.`;

  const res = await callModel(skepticLanes(), system, prompt, 1024, 0.3);
  const parsed = extractJson<SkepticOutput>(res.text);
  const norm = (s: string): "rendah" | "sedang" | "tinggi" => {
    const v = s.toLowerCase();
    if (v.includes("tinggi") || v.includes("high")) return "tinggi";
    if (v.includes("rendah") || v.includes("low")) return "rendah";
    return "sedang";
  };
  return {
    lane: res.lane,
    challenges: (parsed.challenges ?? []).map((c) => ({
      point: c.point ?? "",
      severity: norm(c.severity ?? "sedang"),
    })).filter((c) => c.point),
    alternativeExplanations: parsed.alternativeExplanations ?? [],
    missingEvidence: parsed.missingEvidence ?? [],
  };
}
