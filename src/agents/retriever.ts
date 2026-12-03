// Retriever — agent 1 of 4. Written 2026-12-03.
// Searches TinyFish with several query variants of the claim and returns
// deduplicated results (title, url, snippet). Never fails the job on its
// own: an empty search returns an empty list and the Judge then says
// BELUM TERBUKTI instead of guessing.

import { tinyfishSearch } from "../retrieval";
import type { SearchResult } from "../types";

function queryVariants(claim: string, lang: "id" | "en"): string[] {
  const c = claim.trim().replace(/\s+/g, " ");
  const variants = [c];
  if (lang === "id") {
    variants.push(`cek fakta ${c}`);
    variants.push(`hoaks ${c}`);
  } else {
    variants.push(`fact check ${c}`);
    variants.push(`is it true that ${c}`);
  }
  return [...new Set(variants)].slice(0, 3);
}

export async function runRetriever(
  claim: string,
  lang: "id" | "en",
): Promise<{ results: SearchResult[]; queries: string[] }> {
  const queries = queryVariants(claim, lang);
  const seen = new Set<string>();
  const results: SearchResult[] = [];
  // Sequential on purpose: TinyFish is a shared free lane, keep it gentle.
  for (const q of queries) {
    try {
      const batch = await tinyfishSearch(q);
      for (const r of batch) {
        const key = r.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
        if (!seen.has(key)) {
          seen.add(key);
          results.push(r);
        }
      }
    } catch {
      // One failed query variant must not kill the job; try the next one.
      continue;
    }
    if (results.length >= 10) break;
  }
  return { results: results.slice(0, 10), queries };
}
