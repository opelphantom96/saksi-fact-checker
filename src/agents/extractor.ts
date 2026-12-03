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
): Promise<ExtractedQuote[]> {
  const system =
    "Kamu adalah Extractor SAKSI. Dari teks artikel, kutip kalimat-kalimat VERBATIM " +
    "(salin persis, jangan parafrase) yang relevan untuk memeriksa klaim. " +
    "Jawab HANYA dengan JSON: {\"quotes\": [{\"quote\": \"...\", \"relevance\": \"...\"}]}. " +
    "Maksimal 3 kutipan, masing-masing maksimal 300 karakter. " +
    "Jika tidak ada kalimat relevan, jawab {\"quotes\": []}.";
  const prompt =
    `Klaim: ${claim}\nJudul artikel: ${title}\n\nTeks artikel (dipotong):\n${text.slice(0, MAX_TEXT_CHARS)}`;
  const res = await callModel(["tokenlab", "cohere", "upstage"], system, prompt, 512, 0.1);
  const parsed = extractJson<{ quotes?: ExtractedQuote[] }>(res.text);
  return (parsed.quotes ?? [])
    .filter((q) => q.quote && q.quote.trim().length > 20)
    .slice(0, 3);
}

export async function runExtractor(
  claim: string,
  results: SearchResult[],
): Promise<{ evidence: Evidence[]; fetched: number; blocked: number; snippetFallback: number }> {
  const evidence: Evidence[] = [];
  let fetched = 0;
  let blocked = 0;
  let snippetFallback = 0;

  const top = results.slice(0, MAX_FETCH_URLS);
  const fetchedResults = await tinyfishFetch(top.map((r) => r.url));
  const byUrl = new Map(fetchedResults.map((f) => [f.url, f]));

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
    const cleaned = cleanText(f.text);
    try {
      const quotes = await extractQuotesFromText(claim, f.title || r.title, cleaned);
      if (quotes.length === 0) {
        // Model found nothing quotable: keep a trimmed passage as evidence.
        evidence.push({
          id, url: f.finalUrl || r.url, title: f.title || r.title,
          quote: cleaned.slice(0, 400), via: "fetch", fetchedAt: now,
        });
      } else {
        for (const q of quotes) {
          evidence.push({
            id: `${id}-${evidence.length}`, url: f.finalUrl || r.url,
            title: f.title || r.title, quote: q.quote.trim(),
            via: "fetch", fetchedAt: now,
          });
        }
      }
    } catch {
      // Model extraction failed: fall back to a trimmed passage, not a failure.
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

  return { evidence: evidence.slice(0, 8), fetched, blocked, snippetFallback };
}
