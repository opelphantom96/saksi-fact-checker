# SAKSI — Pemeriksa Fakta Multi-Agent (Indonesia-first)

**Zyrelyx Global AI Hackathon 2026** · solo entry · all code written 1–7 Dec 2026.

SAKSI checks a claim (Indonesian or English) with four specialist agents working in sequence.
Every claim in the verdict must cite a source — claims without a source are dropped automatically.

```
Klaim ──▶ [1 Retriever] ──▶ [2 Extractor] ──▶ [3 Skeptic] ──▶ [4 Judge] ──▶ Verdict
            TinyFish search   TinyFish fetch    Upstage attacks   DeepSeek decides
                              + quote cutting   the claim       BENAR / SALAH /
                                                                BELUM TERBUKTI
```

## Architecture

- **Orchestrator** — hand-written state machine per job (no agent framework):
  `retrieve → extract → attack → judge`. Job store is JSON, progress streams
  live to the UI over SSE.
- **Grounding rule** — enforced in code, not just in the prompt: after the
  Judge returns, any verdict claim whose evidence ids don't resolve to real
  evidence is moved to `droppedClaims`. A verdict with zero grounded claims
  becomes BELUM TERBUKTI.
- **Evidence graph** — every piece of evidence is `{source URL, title, quote,
  via: fetch|snippet}` and every verdict claim links to it.
- **Split validation** — the Skeptic runs on a different model family
  (Upstage solar-mini4) from the Judge (TokenLab DeepSeek), so the attack is an
  independent check.

## Free model lanes (no paid models, no card)

| Role | Primary | Backup |
|---|---|---|
| Judge + Extractor | TokenLab **DeepSeek-V4.1-Flash** | Cohere command-r7b, Upstage solar-mini4 |
| Skeptic | Upstage **solar-mini4** (sejak Hari 2: secepat Cohere, setajam GLM) | TokenLab, Cloudflare GLM-4.7-Flash |

Retrieval: **TinyFish** (search + fetch) — the only retrieval lane (Tavily has no key).
Fetch is often bot-blocked on Indonesian news sites; the Extractor falls back
to the search snippet as evidence instead of failing the job.

## Run it

```bash
npm install
npm run dev        # builds with tsc, serves on http://localhost:3000
```

Open http://localhost:3000, paste a claim, and watch the four agents work live.
`POST /api/jobs {"claim": "..."}` creates a job; `GET /api/jobs/:id/events`
streams SSE progress; run records are saved under `evidence/runs/`.

## Test claims (verified 3–4 Des 2026)

- Hoax: *"Foto buaya berenang di dekat toko kelontong saat banjir adalah asli"* → SALAH
  (Kompas Cek Fakta, 2 Des 2026: foto hasil rekayasa AI, penanda SynthID ditemukan)
- Hoax: *"Bumi itu datar"* → SALAH (4 Des, 42 dtk, 6 klaim berbukti, 12 dibuang)
- True: *"Indonesia merdeka pada 17 Agustus 1945"* → BENAR
- True: *"Sukarno adalah presiden pertama Indonesia"* → BENAR (4 Des, 57 dtk)
- Nuanced: *"Jakarta adalah ibu kota Indonesia"* → BELUM TERBUKTI (UU IKN 2022
  memindahkan ibu kota ke Nusantara; status de jure ambigu — verdict yang
  bisa dipertahankan, bukan kesalahan sistem)

## Deploy (Hari 3, 4 Des 2026)

- **Lokal (live penuh):** server Node di `http://localhost:3000` — 4 agent +
  SSE + graf bukti. `tools/keep-alive.sh` (nohup) me-restart server bila
  port 3000 mati.
- **Cloudflare Workers (demo rekaman):** `https://saksi.andibugil94.workers.dev`
  — Worker `saksi` ter-deploy (script terverifikasi ada di akun), menyajikan
  9 job rekaman nyata + graf bukti. Bukan live: Worker tidak bisa menjalankan
  helper TinyFish MCP / lane model (butuh subprocess + kunci Vault), jadi
  pemeriksaan klaim baru tetap lewat server lokal. Rebuild:
  `node tools/build-demo-worker.mjs` lalu deploy via helper Cloudflare.
  Status rute: saat deploy, `*.workers.dev` mengembalikan error Cloudflare
  1042 untuk script yang dibuat via API (script `quote-api` yang dibuat dari
  dashboard jalan normal) — perlu toggle di dashboard Cloudflare
  (Workers → saksi → Settings → Triggers → aktifkan workers.dev) atau
  tunggu propagasi; lihat DAY3-REPORT.md.

## AI disclosure

SAKSI is an AI-agent system: the four agents are LLM calls (see table above)
orchestrated by hand-written TypeScript. Model outputs are always grounded in
retrieved evidence; nothing in a verdict is asserted without a cited source.

## Credits

- Retrieval: TinyFish
- Models: AMD TokenLab (DeepSeek-V4.1-Flash), Cloudflare Workers AI (GLM-4.7-Flash),
  Cohere, Upstage — all free tiers.
