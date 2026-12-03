// Shared types for SAKSI — written 2026-12-03 for the Zyrelyx hackathon sprint.

export type VerdictLabel = "BENAR" | "SALAH" | "BELUM TERBUKTI";

export interface Evidence {
  id: string;
  url: string;
  title: string;
  /** Short verbatim quote supporting / refuting the claim. */
  quote: string;
  /** "fetch" = full page fetched, "snippet" = search-snippet fallback (fetch blocked). */
  via: "fetch" | "snippet";
  fetchedAt: string;
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  siteName: string;
  date?: string;
}

export interface SkepticChallenge {
  point: string;
  severity: "rendah" | "sedang" | "tinggi";
}

export interface SkepticOutput {
  challenges: SkepticChallenge[];
  alternativeExplanations: string[];
  missingEvidence: string[];
}

export interface ClaimVerdict {
  text: string;
  verdict: VerdictLabel;
  /** ids into Job.evidence — enforced by the grounding filter in the orchestrator. */
  evidenceIds: string[];
}

export interface JudgeOutput {
  verdict: VerdictLabel;
  confidence: number; // 0..1
  reasoning: string;
  claims: ClaimVerdict[];
  droppedClaims: string[]; // claims the judge made that had no evidence (dropped by rule)
}

export type AgentName = "retriever" | "extractor" | "skeptic" | "judge";
export type StepStatus = "pending" | "running" | "done" | "failed";

export interface JobStep {
  agent: AgentName;
  status: StepStatus;
  startedAt?: string;
  endedAt?: string;
  ms?: number;
  /** Short human-readable summary of what the agent produced. */
  summary?: string;
  error?: string;
}

export interface Job {
  id: string;
  claim: string;
  lang: "id" | "en";
  createdAt: string;
  status: "running" | "done" | "failed";
  steps: JobStep[];
  searchResults: SearchResult[];
  evidence: Evidence[];
  skeptic?: SkepticOutput;
  verdict?: JudgeOutput;
  error?: string;
}
