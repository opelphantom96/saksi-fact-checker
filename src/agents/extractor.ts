// Extractor — agent 2 of 4. Written 2026-12-03.
// Fetches the top search results and pulls out short verbatim quotes that
// bear on the claim. Bot-blocked fetches are EXPECTED on Indonesian news
// sites: a blocked URL falls back to its search snippet as evidence
// (marked via:"snippet") instead of failing the job. A source only becomes
// Evidence when it carries a real quote tied to a real URL.

import { tinyfishFetch } from "../retrieval";
import { callModel, extractJson } from "../models";
import type { Evidence, SearchResult } from "../types";

const MAX_FETCH_URLS = 4;
const MAX_TEXT_CHARS = 6000;
/** One extraction call may not hold the whole step hostage: the model lane
 *  can stall to ~70s under load (day 2, Jakarta run). Past 30s the call is
 *  abandoned and the assembly below falls back to a trimmed passage —
 *  the same fallback as a failed extraction, so verdict logic is
 *  untouched. The orphaned helper process exits on its own. */
const EXTRACT_TIMEOUT_MS = 30_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("extraction timeout")), ms)),
  ]);
}

function cleanText(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^[*+\-]\s+.*$/gm, "") // nav / menu bullets
    .trim();
}

interface ExtractedQuote {
  quote: string;
  relevance: string;
}

async function extractQuotesFromText(
  claim: string,
  title: string,
  text: string,
): Promise<{ quotes: ExtractedQuote[]; lane: string }> {
  const system =
    "Kamu adalah Extractor SAKSI. Dari teks artikel, kutip kalimat-kalimat VERBATIM " +
    "(salin persis, jangan parafrase) yang relevan untuk memeriksa klaim. " +
    "Jawab HANYA dengan JSON: {\"quotes\": [{\"quote\": \"...\", \"relevance\": \"...\"}]}. " +
    "Maksimal 3 kutipan, masing-masing maksimal 300 karakter. " +
    "Jika tidak ada kalimat relevan, jawab {\"quotes\": []}.";
  const prompt =
    `Klaim: ${claim}\nJudul artikel: ${title}\n\nTeks artikel (dipotong):\n${text.slice(0, MAX_TEXT_CHARS)}`;
  const res = await callModel(["freemodel", "cohere", "upstage"], system, prompt, 512, 0.1);
  const parsed = extractJson<{ quotes?: ExtractedQuote[] }>(res.text);
  return {
    lane: res.lane,
    quotes: (parsed.quotes ?? [])
      .filter((q) => q.quote && q.quote.trim().length > 20)
      .slice(0, 3),
  };
}

export async function runExtractor(
  claim: string,
  results: SearchResult[],
): Promise<{ evidence: Evidence[]; fetched: number; blocked: number; snippetFallback: number; lanes: string[] }> {
  const evidence: Evidence[] = [];
  let fetched = 0;
  let blocked = 0;
  let snippetFallback = 0;
  const lanes = new Set<string>();

  const top = results.slice(0, MAX_FETCH_URLS);
  const fetchedResults = await tinyfishFetch(top.map((r) => r.url));
  const byUrl = new Map(fetchedResults.map((f) => [f.url, f]));

  // Day 2: the per-article quote extractions are independent model calls.
  // Day 1 ran them sequentially (~10s each x 4 = ~40s of the step). Run
  // them in parallel; the evidence assembly below stays sequential so the
  // evidence ids are identical to day 1 (ev-1-0, ev-2-3, ...).
  const cleanedByUrl = new Map<string, string>();
  for (const r of top) {
    const f = byUrl.get(r.url);
    if (f && f.errors.length === 0 && f.text.trim().length >= 200) {
      cleanedByUrl.set(r.url, cleanText(f.text));
    }
  }
  const quotesByUrl = new Map<string, ExtractedQuote[] | null>();
  await Promise.all([...cleanedByUrl.entries()].map(async ([url, cleaned]) => {
    const r = top.find((x) => x.url === url)!;
    const f = byUrl.get(url)!;
    try {
      const { quotes, lane } = await withTimeout(
        extractQuotesFromText(claim, f.title || r.title, cleaned),
        EXTRACT_TIMEOUT_MS,
      );
      lanes.add(lane);
      quotesByUrl.set(url, quotes);
    } catch {
      // Model extraction failed: the assembly below falls back to a
      // trimmed passage instead of failing the job.
      quotesByUrl.set(url, null);
    }
  }));

  let n = 0;
  for (const r of top) {
    const f = byUrl.get(r.url);
    const id = `ev-${++n}`;
    const now = new Date().toISOString();
    if (!f || f.errors.length > 0 || f.text.trim().length < 200) {
      // Fetch blocked / failed / empty: fall back to the search snippet.
      blocked++;
      if (r.snippet && r.snippet.length > 30) {
        evidence.push({
          id, url: r.url, title: r.title,
          quote: r.snippet.slice(0, 400), via: "snippet", fetchedAt: now,
        });
        snippetFallback++;
      }
      continue;
    }
    fetched++;
    const cleaned = cleanedByUrl.get(r.url)!;
    const quotes = quotesByUrl.get(r.url);
    if (quotes && quotes.length > 0) {
      for (const q of quotes) {
        evidence.push({
          id: `${id}-${evidence.length}`, url: f.finalUrl || r.url,
          title: f.title || r.title, quote: q.quote.trim(),
          via: "fetch", fetchedAt: now,
        });
      }
    } else {
      // No quotable sentence found (or extraction failed): keep a trimmed
      // passage as evidence.
      evidence.push({
        id, url: f.finalUrl || r.url, title: f.title || r.title,
        quote: cleaned.slice(0, 400), via: "fetch", fetchedAt: now,
      });
    }
  }

  // Sources beyond the fetch batch still contribute snippet evidence.
  for (const r of results.slice(MAX_FETCH_URLS)) {
    if (evidence.length >= 8) break;
    if (r.snippet && r.snippet.length > 40) {
      evidence.push({
        id: `ev-${++n}`, url: r.url, title: r.title,
        quote: r.snippet.slice(0, 400), via: "snippet",
        fetchedAt: new Date().toISOString(),
      });
      snippetFallback++;
    }
  }

  return { evidence: evidence.slice(0, 8), fetched, blocked, snippetFallback, lanes: [...lanes] };
}
